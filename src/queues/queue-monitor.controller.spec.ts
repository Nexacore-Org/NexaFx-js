import { Test, TestingModule } from '@nestjs/testing';
import { QueueMonitorController } from './queue-monitor.controller';
import { QUEUE_NAMES } from './queue.constants';
import {
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Queue } from 'bull';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuditService } from '../audit/audit.service';

describe('QueueMonitorController', () => {
  let controller: QueueMonitorController;
  let mockQueue: Queue;
  let auditService: { log: jest.Mock };

  beforeEach(async () => {
    mockQueue = {
      getWaitingCount: jest.fn().mockResolvedValue(1),
      getActiveCount: jest.fn().mockResolvedValue(2),
      getCompletedCount: jest.fn().mockResolvedValue(3),
      getFailedCount: jest.fn().mockResolvedValue(4),
      getDelayedCount: jest.fn().mockResolvedValue(5),
      getFailed: jest
        .fn()
        .mockResolvedValue([
          { id: '1', name: 'test-job', failedReason: 'error', timestamp: 123 },
        ]),
      getJob: jest.fn(),
      clean: jest.fn(),
    } as unknown as Queue;

    auditService = { log: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [QueueMonitorController],
      providers: [
        { provide: `BullQueue_${QUEUE_NAMES.DEFAULT}`, useValue: mockQueue },
        { provide: `BullQueue_${QUEUE_NAMES.EMAIL}`, useValue: mockQueue },
        {
          provide: `BullQueue_${QUEUE_NAMES.NOTIFICATION}`,
          useValue: mockQueue,
        },
        {
          provide: `BullQueue_${QUEUE_NAMES.TRANSACTION}`,
          useValue: mockQueue,
        },
        { provide: `BullQueue_${QUEUE_NAMES.WEBHOOKS}`, useValue: mockQueue },
        {
          provide: `BullQueue_${QUEUE_NAMES.STATEMENTS}`,
          useValue: mockQueue,
        },
        {
          provide: `BullQueue_${QUEUE_NAMES.ADMIN_EXPORTS}`,
          useValue: mockQueue,
        },
        { provide: AuditService, useValue: auditService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<QueueMonitorController>(QueueMonitorController);
  });

  it('aggregates counts correctly in getAll()', async () => {
    const stats = await controller.getAll();
    expect(stats[QUEUE_NAMES.EMAIL]).toEqual({
      waiting: 1,
      active: 2,
      completed: 3,
      failed: 4,
      delayed: 5,
    });
  });

  it('retrieves failed jobs correctly', async () => {
    const failedJobs = await controller.getFailed(QUEUE_NAMES.EMAIL);
    expect(failedJobs).toEqual([
      { id: '1', name: 'test-job', failedReason: 'error', timestamp: 123 },
    ]);
  });

  it('throws NotFoundException for unknown queue', async () => {
    await expect(controller.getFailed('unknown-queue')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('returns 409 when retrying a non-failed job', async () => {
    const job = {
      id: 'job-1',
      isFailed: jest.fn().mockResolvedValue(false),
      retry: jest.fn(),
    };
    (mockQueue.getJob as jest.Mock).mockResolvedValue(job);

    await expect(
      controller.retryFailed(QUEUE_NAMES.EMAIL, 'job-1', { user: { id: 'admin-1' } }),
    ).rejects.toThrow(ConflictException);
    expect(job.retry).not.toHaveBeenCalled();
  });

  it('denies retry for non-idempotent transaction jobs', async () => {
    const job = {
      id: 'job-2',
      data: {},
      isFailed: jest.fn().mockResolvedValue(true),
      retry: jest.fn(),
    };
    (mockQueue.getJob as jest.Mock).mockResolvedValue(job);

    await expect(
      controller.retryFailed(QUEUE_NAMES.TRANSACTION, 'job-2', {
        user: { id: 'admin-1' },
      }),
    ).rejects.toThrow(ForbiddenException);
    expect(job.retry).not.toHaveBeenCalled();
  });

  it('logs an audit entry when retrying a failed job', async () => {
    const job = {
      id: 'job-3',
      isFailed: jest.fn().mockResolvedValue(true),
      retry: jest.fn().mockResolvedValue(undefined),
    };
    (mockQueue.getJob as jest.Mock).mockResolvedValue(job);

    const result = await controller.retryFailed(QUEUE_NAMES.EMAIL, 'job-3', {
      user: { id: 'admin-1' },
    });

    expect(result).toEqual({ id: 'job-3', retried: true });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'queue.job.retried',
        actorId: 'admin-1',
        metadata: { queue: QUEUE_NAMES.EMAIL, jobId: 'job-3' },
      }),
    );
  });

  it('logs an audit entry when cleaning failed jobs', async () => {
    (mockQueue.clean as jest.Mock).mockResolvedValue([
      { id: 'job-4' },
      { id: 'job-5' },
    ]);

    const result = await controller.cleanFailed(
      QUEUE_NAMES.EMAIL,
      { limit: 10 },
      { user: { id: 'admin-1' } },
    );

    expect(result).toEqual({ cleaned: 2, jobIds: ['job-4', 'job-5'] });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'queue.failed.cleaned',
        actorId: 'admin-1',
        metadata: expect.objectContaining({
          queue: QUEUE_NAMES.EMAIL,
          jobIds: ['job-4', 'job-5'],
          count: 2,
        }),
      }),
    );
  });
});
