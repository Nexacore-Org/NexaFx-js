import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MetricsService } from './metrics.service';
import { MetricsController } from './metrics.controller';
import { MetricsInterceptor } from './metrics.interceptor';

@Module({
  controllers: [MetricsController],
  providers: [
    MetricsService,
    MetricsInterceptor,
    { provide: APP_INTERCEPTOR, useExisting: MetricsInterceptor },
  ],
  exports: [MetricsService, MetricsInterceptor],
})
export class MetricsModule {}
