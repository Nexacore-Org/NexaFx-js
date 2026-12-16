import { Process, Processor } from '@nestjs/bull';
import { Job } from 'bull';
import { QUEUE_NAMES } from '../queues/queue.constants';
import { BulkPaymentsService } from './bulk-payments.service';

@Processor(QUEUE_NAMES.BULK_PAYMENTS)
export class BulkPaymentsProcessor {
  constructor(private readonly bulkPayments: BulkPaymentsService) {}

  @Process('process')
  async handle(job: Job<{ bulkPaymentId: string }>): Promise<void> {
    await this.bulkPayments.processBulkPayment(job.data.bulkPaymentId);
  }
}
