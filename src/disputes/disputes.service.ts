import { ConfigService } from '@nestjs/config';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ClusterCron } from '../common/locks/cluster-cron.decorator';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, MoreThan, Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DisputeEntity } from './entities/dispute.entity';
import { DisputeMessageEntity } from './entities/dispute-message.entity';
import { Dispute, DisputeStatus } from './dispute.entity';
import { FileDisputeDto, DisputeMessageDto, EscalateDisputeDto } from './dto/dispute.dto';
import { TransactionStatus } from '../transactions/transaction.entity';
import { TransactionsService } from '../transactions/transactions.service';
import { clampPaging } from '../common/dtos/pagination-query.dto';

export interface OpenDisputeDto {
  transactionId: string;
  userId: string;
  reason: string;
}

export interface ResolveDisputeDto {
  status: DisputeStatus.RESOLVED | DisputeStatus.REJECTED;
  resolution: string;
}

const AUTO_CLOSE_BATCH = 200;

@Injectable()
export class DisputesService {
  private readonly logger = new Logger(DisputesService.name);

  constructor(
    @InjectRepository(DisputeEntity)
    private readonly disputeRepo: Repository<DisputeEntity>,
    @InjectRepository(DisputeMessageEntity)
    private readonly messageRepo: Repository<DisputeMessageEntity>,
    @InjectRepository(Dispute)
    private readonly disputeV2Repo: Repository<Dispute>,
    private readonly transactionsService: TransactionsService,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async fileDispute(userId: string, dto: FileDisputeDto) {
    const dispute = this.disputeRepo.create({
      userId,
      transactionId: dto.transactionId,
      reason: dto.reason,
      description: dto.description,
      status: 'open',
      escalationLevel: 1,
    });

    const saved = await this.disputeRepo.save(dispute);

    // Auto-create initial message
    const message = this.messageRepo.create({
      disputeId: saved.id,
      senderId: userId,
      senderRole: 'user',
      message: dto.description || dto.reason,
    });
    await this.messageRepo.save(message);

    this.eventEmitter.emit('dispute.filed', {
      disputeId: saved.id,
      userId,
      transactionId: dto.transactionId,
    });

    return {
      success: true,
      data: saved,
    };
  }

  async findAllByUser(userId: string, rawPage?: number, rawLimit?: number) {
    const { page, limit } = clampPaging(rawPage, rawLimit);
    const offset = (page - 1) * limit;

    const [items, total] = await this.disputeRepo.findAndCount({
      where: { userId },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });

    return {
      success: true,
      data: items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string, userId: string) {
    const dispute = await this.disputeRepo.findOne({
      where: { id, userId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const messages = await this.messageRepo.find({
      where: { disputeId: id },
      order: { createdAt: 'ASC' },
    });

    return {
      success: true,
      data: {
        ...dispute,
        messages,
      },
    };
  }

  async escalate(id: string, userId: string, dto: EscalateDisputeDto) {
    const dispute = await this.disputeRepo.findOne({
      where: { id, userId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    if (dispute.status === 'resolved' || dispute.status === 'rejected') {
      throw new ConflictException('Cannot escalate a resolved or rejected dispute');
    }

    dispute.escalationLevel += 1;
    dispute.status = 'escalated';
    if (dto.assignTo) {
      dispute.assignedTo = dto.assignTo;
    }

    const updated = await this.disputeRepo.save(dispute);

    // Log escalation message
    const message = this.messageRepo.create({
      disputeId: id,
      senderId: userId,
      senderRole: 'user',
      message: `Dispute escalated to level ${updated.escalationLevel}`,
    });
    await this.messageRepo.save(message);

    this.eventEmitter.emit('dispute.escalated', {
      disputeId: id,
      userId,
      escalationLevel: updated.escalationLevel,
      assignedTo: dto.assignTo,
    });

    return {
      success: true,
      data: updated,
    };
  }

  async addMessage(disputeId: string, userId: string, senderRole: 'user' | 'admin', dto: DisputeMessageDto) {
    if (!userId) {
      throw new NotFoundException('Dispute not found');
    }

    // Users may only post into their own disputes; admin senders are not
    // scoped by owner. Anything not accessible to the caller is a 404.
    const dispute = await this.disputeRepo.findOne({
      where: senderRole === 'admin' ? { id: disputeId } : { id: disputeId, userId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    const message = this.messageRepo.create({
      disputeId,
      senderId: userId,
      senderRole,
      message: dto.message,
    });

    const saved = await this.messageRepo.save(message);

    return {
      success: true,
      data: saved,
    };
  }

  async resolve(id: string, userId: string) {
    if (!userId) {
      throw new NotFoundException('Dispute not found');
    }
    const dispute = await this.disputeRepo.findOne({
      where: { id, userId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    if (dispute.status === 'resolved' || dispute.status === 'rejected') {
      throw new BadRequestException('Dispute is already closed');
    }

    dispute.status = 'resolved';
    dispute.resolvedAt = new Date();
    const updated = await this.disputeRepo.save(dispute);

    this.eventEmitter.emit('dispute.resolved', { disputeId: id, userId });

    return {
      success: true,
      data: updated,
    };
  }

  async reject(id: string, userId: string) {
    if (!userId) {
      throw new NotFoundException('Dispute not found');
    }
    const dispute = await this.disputeRepo.findOne({
      where: { id, userId },
    });

    if (!dispute) {
      throw new NotFoundException('Dispute not found');
    }

    if (dispute.status === 'resolved' || dispute.status === 'rejected') {
      throw new BadRequestException('Dispute is already closed');
    }

    dispute.status = 'rejected';
    dispute.resolvedAt = new Date();
    const updated = await this.disputeRepo.save(dispute);

    this.eventEmitter.emit('dispute.rejected', { disputeId: id, userId });

    return {
      success: true,
      data: updated,
    };
  }

  async openDispute(dto: OpenDisputeDto): Promise<Dispute> {
    const tx = await this.transactionsService.findById(dto.transactionId);

    if (tx.status !== TransactionStatus.COMPLETED) {
      throw new BadRequestException(
        'Disputes can only be opened on completed transactions',
      );
    }

    const dispute = this.disputeV2Repo.create({
      transactionId: dto.transactionId,
      userId: dto.userId,
      reason: dto.reason,
      status: DisputeStatus.OPEN,
      resolution: null,
      resolvedAt: null,
    });

    const saved = await this.disputeV2Repo.save(dispute);
    this.eventEmitter.emit('dispute.opened', {
      disputeId: saved.id,
      userId: dto.userId,
    });
    return saved;
  }

  async resolveDispute(id: string, dto: ResolveDisputeDto): Promise<Dispute> {
    const dispute = await this.findDisputeById(id);

    if (
      dispute.status === DisputeStatus.RESOLVED ||
      dispute.status === DisputeStatus.REJECTED
    ) {
      throw new BadRequestException('Dispute is already closed');
    }

    dispute.status = dto.status;
    dispute.resolution = dto.resolution;
    dispute.resolvedAt = new Date();

    const saved = await this.disputeV2Repo.save(dispute);
    this.eventEmitter.emit('dispute.updated', {
      disputeId: saved.id,
      userId: saved.userId,
      status: saved.status,
    });
    return saved;
  }

  async findDisputeById(id: string): Promise<Dispute> {
    const dispute = await this.disputeV2Repo.findOne({ where: { id } });
    if (!dispute) throw new NotFoundException(`Dispute ${id} not found`);
    return dispute;
  }

  @ClusterCron(CronExpression.EVERY_DAY_AT_MIDNIGHT, 'disputes:auto-close-stale')
  async autoCloseStaleDisputes(): Promise<void> {
    const days =
      this.config?.get<number>('disputes.autoCloseAfterDays') ?? 30;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const openStatuses = [DisputeStatus.OPEN, DisputeStatus.UNDER_REVIEW];
    let lastId: string | null = null;

    for (;;) {
      const batch: Dispute[] = await this.disputeV2Repo.find({
        select: { id: true },
        where: {
          status: In(openStatuses),
          createdAt: LessThan(cutoff),
          ...(lastId ? { id: MoreThan(lastId) } : {}),
        },
        order: { id: 'ASC' },
        take: AUTO_CLOSE_BATCH,
      });
      if (batch.length === 0) break;
      const ids = batch.map((d) => d.id);
      lastId = ids[ids.length - 1]!;

      try {
        // The status guard means a resolution written meanwhile is left alone.
        const result = await this.disputeV2Repo
          .createQueryBuilder()
          .update(Dispute)
          .set({
            status: DisputeStatus.RESOLVED,
            resolution: `Auto-closed after ${days} days`,
            resolvedAt: new Date(),
          })
          .where('id IN (:...ids)', { ids })
          .andWhere('status IN (:...openStatuses)', { openStatuses })
          .returning(['id', 'userId'])
          .execute();

        for (const row of result.raw as Array<{ id: string; userId: string }>) {
          this.eventEmitter.emit('dispute.auto_closed', {
            disputeId: row.id,
            userId: row.userId,
          });
          this.logger.log(`Auto-closed dispute ${row.id}`);
        }
      } catch (error) {
        this.logger.error(
          `Auto-close failed for disputes ${ids[0]}..${lastId}: ${(error as Error).message}`,
        );
      }

      if (batch.length < AUTO_CLOSE_BATCH) break;
    }
  }
}
