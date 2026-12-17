import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  UseGuards,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Req,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
} from '@nestjs/swagger';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { AuditService } from '../audit/audit.service';
import { QUEUE_NAMES } from './queue.constants';
import { CleanFailedDto } from './dto/clean-failed.dto';

@ApiTags('queues')
@ApiBearerAuth()
import { QUEUE_NAMES, QueueName } from './queue.constants';

const DEFAULT_FAILED_PAGE_SIZE = 50;
const MAX_FAILED_PAGE_SIZE = 200;

const SENSITIVE_DATA_KEYS = new Set([
  'resetUrl',
  'reseturl',
  'resetToken',
  'resettoken',
  'token',
  'rawToken',
  'rawtoken',
  'html',
  'text',
  'secret',
  'password',
  'authorization',
]);

function positiveInt(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function redactJobData(data: unknown): unknown {
  if (data === null || typeof data !== 'object') return data;
  if (Array.isArray(data)) return data.map((item) => redactJobData(item));
  const redacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (SENSITIVE_DATA_KEYS.has(key.toLowerCase())) {
      redacted[key] = '[REDACTED]';
    } else {
      redacted[key] = redactJobData(value);
    }
  }
  return redacted;
}

@ApiTags('queue monitor')
@ApiBearerAuth('access-token')
@Controller('queues')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class QueueMonitorController {
  constructor(
    @InjectQueue(QUEUE_NAMES.DEFAULT) private readonly defaultQueue: Queue,
    @InjectQueue(QUEUE_NAMES.EMAIL) private readonly emailQueue: Queue,
    @InjectQueue(QUEUE_NAMES.NOTIFICATION)
    private readonly notificationQueue: Queue,
    @InjectQueue(QUEUE_NAMES.TRANSACTION)
    private readonly transactionQueue: Queue,
    @InjectQueue(QUEUE_NAMES.WEBHOOKS) private readonly webhooksQueue: Queue,
    @InjectQueue(QUEUE_NAMES.STATEMENTS)
    private readonly statementsQueue: Queue,
    @InjectQueue(QUEUE_NAMES.ADMIN_EXPORTS)
    private readonly adminExportsQueue: Queue,
    private readonly auditService: AuditService,
  ) {}

  private getQueue(name: string): Queue {
    const queues: Record<string, Queue> = {
      [QUEUE_NAMES.DEFAULT]: this.defaultQueue,
      [QUEUE_NAMES.EMAIL]: this.emailQueue,
      [QUEUE_NAMES.NOTIFICATION]: this.notificationQueue,
      [QUEUE_NAMES.TRANSACTION]: this.transactionQueue,
      [QUEUE_NAMES.WEBHOOKS]: this.webhooksQueue,
      [QUEUE_NAMES.STATEMENTS]: this.statementsQueue,
      [QUEUE_NAMES.ADMIN_EXPORTS]: this.adminExportsQueue,
    };
    const queue = queues[name];
    if (!queue) {
      throw new NotFoundException(`Queue '${name}' not found`);
    }
    return queue;
  }

  @Get()
  @ApiOperation({ summary: 'Get counts for all queues' })
  @ApiResponse({ status: 200, description: 'Queue statistics' })
  async getAll() {
    const names = Object.values(QUEUE_NAMES);
    const stats: Record<string, any> = {};
    for (const name of names) {
      const queue = this.getQueue(name);
      const [waiting, active, completed, failed, delayed] = await Promise.all([
        queue.getWaitingCount(),
        queue.getActiveCount(),
        queue.getCompletedCount(),
        queue.getFailedCount(),
        queue.getDelayedCount(),
      ]);
      stats[name] = { waiting, active, completed, failed, delayed };
    }
    return stats;
  }

  @Get(':name/failed')
  @ApiOperation({ summary: 'List failed jobs for a queue' })
  @ApiParam({ name: 'name', description: 'Queue name' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Failed jobs' })
  @ApiResponse({ status: 404, description: 'Queue not found' })
  async getFailed(
    @Param('name') name: string,
    @Query('page') page = 1,
    @Query('limit') limit = 20,
  ) {
    const queue = this.getQueue(name);
    const start = (Number(page) - 1) * Number(limit);
    const end = start + Number(limit) - 1;
    return queue.getFailed(start, end);
    const pageNumber = positiveInt(page, 1, Number.MAX_SAFE_INTEGER);
    const pageSize = positiveInt(limit, DEFAULT_FAILED_PAGE_SIZE, MAX_FAILED_PAGE_SIZE);
    const start = (pageNumber - 1) * pageSize;
    const [jobs, total] = await Promise.all([
      queue.getFailed(start, start + pageSize - 1),
      queue.getFailedCount(),
    ]);
    return {
      items: jobs.map((job) => ({
        id: job.id,
        name: job.name,
        failedReason: job.failedReason,
        timestamp: job.timestamp,
        attemptsMade: job.attemptsMade,
        data: redactJobData(job.data),
      })),
      total,
      page: pageNumber,
      limit: pageSize,
    };
  }

  @Post(':name/retry/:jobId')
  @ApiOperation({ summary: 'Retry a failed job' })
  @ApiParam({ name: 'name', description: 'Queue name' })
  @ApiParam({ name: 'jobId', description: 'Job id' })
  @ApiResponse({ status: 201, description: 'Job retried' })
  @ApiResponse({ status: 404, description: 'Queue or job not found' })
  @ApiResponse({ status: 409, description: 'Job is not in failed state' })
  @ApiResponse({ status: 403, description: 'Retry denied for queue' })
  async retryFailed(
    @Param('name') name: string,
    @Param('jobId') jobId: string,
    @Req() req: any,
  ) {
    const queue = this.getQueue(name);
    const job = await queue.getJob(jobId);
    if (!job) {
      throw new NotFoundException(`Job '${jobId}' not found in queue '${name}'`);
    }

    const isFailed = await job.isFailed();
    if (!isFailed) {
      throw new ConflictException(
        `Job '${jobId}' is not in failed state and cannot be retried`,
      );
    }

    // Money-movement jobs are not idempotent; retrying them can double-apply
    // transactions. Deny retry on the transaction queue unless the job is
    // explicitly marked idempotent.
    if (name === QUEUE_NAMES.TRANSACTION && !job.data?.idempotent) {
      throw new ForbiddenException(
        `Retry denied for non-idempotent job '${jobId}' on queue '${name}'`,
      );
    }

    await job.retry();

    await this.auditService.log({
      action: 'queue.job.retried',
      actorId: req?.user?.id,
      resource: 'queue',
      resourceId: name,
      metadata: { queue: name, jobId },
    });

    return { id: job.id, retried: true };
  }

  @Delete(':name/failed')
  @ApiOperation({ summary: 'Clean failed jobs from a queue' })
  @ApiParam({ name: 'name', description: 'Queue name' })
  @ApiResponse({ status: 200, description: 'Failed jobs cleaned' })
  @ApiResponse({ status: 404, description: 'Queue not found' })
  async cleanFailed(
    @Param('name') name: string,
    @Query() query: CleanFailedDto,
    @Req() req: any,
  ) {
    const queue = this.getQueue(name);
    const maxJobs = query.limit ?? 100;
    const removed = await queue.clean(0, 'failed', maxJobs);

    await this.auditService.log({
      action: 'queue.failed.cleaned',
      actorId: req?.user?.id,
      resource: 'queue',
      resourceId: name,
      metadata: {
        queue: name,
        jobIds: removed.map((job) => job.id),
        count: removed.length,
      },
    });

    return { cleaned: removed.length, jobIds: removed.map((job) => job.id) };
  }
}
