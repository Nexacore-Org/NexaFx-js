import { Module } from '@nestjs/common';
import {
  buildRedisOptions,
  logRedisOutages,
} from '../../config/redis.config';
import Redis from 'ioredis';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EndpointRateLimitConfigEntity } from './entities/endpoint-rate-limit-config.entity';
import {
  ENDPOINT_RATE_LIMIT_REDIS,
  EndpointRateLimitService,
} from './services/endpoint-rate-limit.service';
import { EndpointRateLimitGuard } from './guards/endpoint-rate-limit.guard';
import { EndpointRateLimitController } from './controllers/endpoint-rate-limit.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([EndpointRateLimitConfigEntity]),
  ],
  controllers: [EndpointRateLimitController],
  providers: [
    {
      provide: ENDPOINT_RATE_LIMIT_REDIS,
      useFactory: () => {
        const client = new Redis(buildRedisOptions());
        logRedisOutages(client, 'endpoint-rate-limit');
        return client;
      },
    },
    EndpointRateLimitService,
    EndpointRateLimitGuard,
  ],
  exports: [EndpointRateLimitService, EndpointRateLimitGuard],
})
export class EndpointRateLimitModule {}
