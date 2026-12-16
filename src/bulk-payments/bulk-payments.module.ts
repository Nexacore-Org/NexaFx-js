import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { BulkPaymentEntity } from './entities/bulk-payment.entity';
import { BulkPaymentItemEntity } from './entities/bulk-payment-item.entity';
import { TransactionEntity } from '../modules/transactions/entities/transaction.entity';
import { BulkPaymentsService } from './bulk-payments.service';
import { BulkPaymentsController } from './bulk-payments.controller';
import { BulkPaymentsProcessor } from './bulk-payments.processor';
import { BullModule } from '@nestjs/bull';
import { QUEUE_NAMES, getDefaultJobOptions, isBullEnabled } from '../queues/queue.constants';

@Module({
  imports: [
    TypeOrmModule.forFeature([BulkPaymentEntity, BulkPaymentItemEntity, TransactionEntity]),
    EventEmitterModule.forRoot(),
    ...(isBullEnabled()
      ? [
          BullModule.registerQueue({
            name: QUEUE_NAMES.BULK_PAYMENTS,
            defaultJobOptions: getDefaultJobOptions(),
          }),
        ]
      : []),
  ],
  controllers: [BulkPaymentsController],
  providers: [BulkPaymentsService, BulkPaymentsProcessor],
  exports: [BulkPaymentsService],
})
export class BulkPaymentsModule {}
