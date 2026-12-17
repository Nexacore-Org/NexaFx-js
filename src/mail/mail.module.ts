import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import {
  QUEUE_NAMES,
  getDefaultJobOptions,
  isBullEnabled,
} from '../queues/queue.constants';
import { EmailQueueService } from './email-queue.service';
import { MailProcessor } from './mail.processor';
import { MailService } from './mail.service';

// `@InjectQueue` only resolves where the queue is registered, so it has to be
// imported here; without it EmailQueueService silently sends everything inline.
const emailQueue = isBullEnabled()
  ? [
      BullModule.registerQueue({
        name: QUEUE_NAMES.EMAIL,
        defaultJobOptions: getDefaultJobOptions(),
      }),
    ]
  : [];

@Module({
  imports: [...emailQueue],
  providers: [MailService, EmailQueueService],
  exports: [MailService, EmailQueueService],
})
export class MailModule {}

@Module({
  imports: [
    MailModule,
    BullModule.registerQueue({
      name: QUEUE_NAMES.EMAIL,
      defaultJobOptions: getDefaultJobOptions(),
    }),
  ],
  providers: [MailProcessor],
  exports: [BullModule],
})
export class MailQueueModule {}
