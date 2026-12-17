import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bull';
import {
  QUEUE_NAMES,
  getDefaultJobOptions,
  isBullEnabled,
} from '../../queues/queue.constants';
import { PushDeliveryProcessor } from './push-delivery.processor';
import { DeviceToken } from '../device-token.entity';
import { PushNotificationService } from './push.service';
import { DevicesController } from '../devices.controller';
import { NotificationBatchingService } from '../notification-batching.service';
import { NotificationListener } from '../notification.listener';
import { NotificationPreference } from '../../notification-preferences/notification-preference.entity';
import { NotificationPreferencesModule } from '../../notification-preferences/notification-preferences.module';
import { FcmV1Provider } from './fcm-v1.provider';
import { ApnsProvider } from './apns.provider';

@Module({
  imports: [
    TypeOrmModule.forFeature([DeviceToken, NotificationPreference]),
    NotificationPreferencesModule,
    HttpModule,
    ...(isBullEnabled()
      ? [
          BullModule.registerQueue({
            name: QUEUE_NAMES.NOTIFICATION,
            defaultJobOptions: getDefaultJobOptions(),
          }),
        ]
      : []),
  ],
  controllers: [DevicesController],
  providers: [
    PushNotificationService,
    FcmV1Provider,
    ApnsProvider,
    NotificationBatchingService,
    NotificationListener,
    ...(isBullEnabled() ? [PushDeliveryProcessor] : []),
  ],
  exports: [
    PushNotificationService,
    FcmV1Provider,
    ApnsProvider,
    NotificationBatchingService,
  ],
})
export class PushModule {}
