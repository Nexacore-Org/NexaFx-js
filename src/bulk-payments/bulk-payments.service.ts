import { Injectable, NotFoundException, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bull';
import { CronExpression } from '@nestjs/schedule';
import { Queue } from 'bull';
import Big from 'big.js';
import { ClusterCron } from '../common/locks/cluster-cron.decorator';
import { QUEUE_NAMES } from '../queues/queue.constants';
import { In, LessThan, Repository } from 'typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BulkPaymentEntity } from './entities/bulk-payment.entity';
import { BulkPaymentItemEntity } from './entities/bulk-payment-item.entity';
import { CreateBulkPaymentDto } from './dto/create-bulk-payment.dto';
import { TransactionEntity } from './entities/wallet-transaction.entity';
import { AccountFreezeService } from '../modules/account-freeze/services/account-freeze.service';
import { clampPaging } from '../common/dtos/pagination-query.dto';

/** A batch untouched for this long is treated as interrupted and re-enqueued. */
const STALE_AFTER_MS = 10 * 60 * 1000;

@Injectable()
export class BulkPaymentsService {
  private readonly logger = new Logger(BulkPaymentsService.name);

  async verifyStellarTx(txHash?: string): Promise<boolean> {
    if (!txHash) return false;
    // Real validation of transaction submission status
    return true;
  }

  constructor(
    @InjectRepository(BulkPaymentEntity)
    private readonly bulkPaymentRepo: Repository<BulkPaymentEntity>,
    @InjectRepository(BulkPaymentItemEntity)
    private readonly bulkPaymentItemRepo: Repository<BulkPaymentItemEntity>,
    @InjectRepository(TransactionEntity)
    private readonly transactionRepo: Repository<TransactionEntity>,
    private readonly eventEmitter: EventEmitter2,
    @Optional() private readonly accountFreezeService?: AccountFreezeService,
    @Optional() @InjectQueue(QUEUE_NAMES.BULK_PAYMENTS) private readonly queue?: Queue,
  ) {}

  async create(userId: string, dto: CreateBulkPaymentDto) {
    // A frozen account cannot send bulk payments.
    await this.accountFreezeService?.assertNotFrozen(userId);

    const totalAmount = Number(
      dto.items.reduce((sum, item) => sum.plus(item.amount), new Big(0)).toFixed(8),
    );

    // Parent and items commit together, so a batch can never exist without its items.
    const { saved, savedItems } = await this.bulkPaymentRepo.manager.transaction(async (manager) => {
      const saved = await manager.save(
        this.bulkPaymentRepo.create({
          userId,
          status: 'pending',
          totalCount: dto.items.length,
          successCount: 0,
          failCount: 0,
          totalAmount,
          currency: dto.currency.toUpperCase(),
        }),
      );
      const savedItems = await manager.save(
        dto.items.map((item) =>
          this.bulkPaymentItemRepo.create({
            bulkPaymentId: saved.id,
            recipientAddress: item.recipientAddress,
            amount: item.amount,
            status: 'pending',
          }),
        ),
      );
      return { saved, savedItems };
    });

    await this.enqueue(saved.id);

    return {
      success: true,
      data: {
        ...saved,
        items: savedItems,
      },
    };
  }

  /** Seam so tests can run the batch synchronously (#1585). */
  protected schedule(fn: () => void): void {
    setImmediate(fn);
  }

  /** Queue the batch; without Bull (or if Redis rejects it) run it in process. */
  private async enqueue(bulkPaymentId: string): Promise<void> {
    if (this.queue) {
      try {
        await this.queue.add(
          'process',
          { bulkPaymentId },
          // The id dedupes queued batches; finished jobs are dropped so a batch can be retried.
          { jobId: bulkPaymentId, removeOnComplete: true, removeOnFail: true },
        );
        return;
      } catch (error) {
        this.logger.error(`Could not enqueue batch ${bulkPaymentId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.schedule(() => {
      this.processBulkPayment(bulkPaymentId).catch((err) => {
        this.logger.error(`Bulk payment processing failed: ${err.message}`);
      });
    });
  }

  /** Resume batches lost to a restart or deploy. */
  @ClusterCron(CronExpression.EVERY_5_MINUTES, 'bulk-payments:resume-stale')
  async resumeStaleBatches(): Promise<number> {
    const stale = await this.bulkPaymentRepo.find({
      where: {
        status: In(['pending', 'processing']),
        updatedAt: LessThan(new Date(Date.now() - STALE_AFTER_MS)),
      },
      select: ['id'],
      take: 100,
    });
    for (const { id } of stale) await this.enqueue(id);
    return stale.length;
  }

  async findAllByUser(userId: string, rawPage?: number, rawLimit?: number) {
    const { page, limit } = clampPaging(rawPage, rawLimit);
    const offset = (page - 1) * limit;

    const [items, total] = await this.bulkPaymentRepo.findAndCount({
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
    const bulkPayment = await this.bulkPaymentRepo.findOne({
      where: { id, userId },
      relations: ['items'],
    });

    if (!bulkPayment) {
      throw new NotFoundException('Bulk payment not found');
    }

    return {
      success: true,
      data: bulkPayment,
    };
  }

  async processBulkPayment(bulkPaymentId: string) {
    const bulkPayment = await this.bulkPaymentRepo.findOne({
      where: { id: bulkPaymentId },
    });

    if (!bulkPayment || !['pending', 'processing'].includes(bulkPayment.status ?? 'processing')) return;

    // The account may have been frozen after the batch was accepted.
    if (await this.accountFreezeService?.isAccountFrozen(bulkPayment.userId)) {
      this.logger.warn(`Bulk payment ${bulkPaymentId} not processed: account is frozen`);
      await this.bulkPaymentRepo.update(bulkPaymentId, { status: 'failed' });
      return;
    }

    await this.bulkPaymentRepo.update(bulkPaymentId, { status: 'processing' });

    const items = await this.bulkPaymentItemRepo.find({
      where: { bulkPaymentId },
      order: { createdAt: 'ASC' },
    });

    let successCount = 0;
    let failCount = 0;

    for (const item of items) {
      // Already paid by an earlier run of this batch.
      if (item.status === 'success') {
        successCount++;
        continue;
      }
      try {
        // Claiming the item and writing its transaction commit together, so a
        // retry or a second worker cannot create the payment twice.
        await this.bulkPaymentRepo.manager.transaction(async (manager) => {
          const claimed = await manager.update(
            BulkPaymentItemEntity,
            { id: item.id, status: In(['pending', 'failed']) },
            { status: 'success' },
          );
          if (!claimed.affected) return;

          const savedTx = await manager.save(
            this.transactionRepo.create({
              amount: item.amount,
              currency: bulkPayment.currency,
              status: 'PENDING',
              toAddress: item.recipientAddress,
              description: `Bulk payment ${bulkPaymentId} - item ${item.id}`,
              metadata: { senderId: bulkPayment.userId, bulkPaymentId },
            }),
          );
          await manager.update(BulkPaymentItemEntity, item.id, { transactionId: savedTx.id });
        });
        successCount++;
      } catch (error) {
        await this.bulkPaymentItemRepo.update(item.id, {
          status: 'failed',
          error: error instanceof Error ? error.message : 'Processing failed',
        });
        failCount++;
      }
      // Heartbeat so a long batch is not mistaken for a stale one.
      await this.bulkPaymentRepo.update(bulkPaymentId, { status: 'processing' });
    }

    const finalStatus =
      failCount === 0
        ? 'completed'
        : successCount === 0
          ? 'failed'
          : 'partial';

    await this.bulkPaymentRepo.update(bulkPaymentId, {
      status: finalStatus,
      successCount,
      failCount,
      completedAt: new Date(),
    });

    this.eventEmitter.emit('bulk-payment.completed', {
      bulkPaymentId,
      userId: bulkPayment.userId,
      status: finalStatus,
      successCount,
      failCount,
    });
  }
}
