import { OnQueueFailed, Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { QUEUE_NAMES } from '../../queues/queue.constants';
import { PUSH_DELIVERY_JOB, PushDeliveryJob } from './push-delivery';
import { PushNotificationService } from './push.service';

/**
 * Delivery only: preferences were checked before the job was enqueued. A
 * transient failure throws, so Bull retries this one device with backoff.
 */
@Processor(QUEUE_NAMES.NOTIFICATION)
export class PushDeliveryProcessor {
  private readonly logger = new Logger(PushDeliveryProcessor.name);

  constructor(private readonly push: PushNotificationService) {}

  @Process(PUSH_DELIVERY_JOB)
  async deliver(job: Job<PushDeliveryJob>): Promise<void> {
    const { userId, tokenId, payload } = job.data;
    await this.push.sendToUser(userId, payload, [tokenId]);
  }

  @OnQueueFailed()
  onFailed(job: Job<PushDeliveryJob>, error: Error): void {
    this.logger.warn(
      `Push job ${job.id} failed on attempt ${job.attemptsMade}: ${error.message}`,
    );
  }
}
