import { Module } from '@nestjs/common';
import {
  buildRedisOptions,
  logRedisOutages,
} from '../../config/redis.config';
import { Inject, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redis = config.get<{ host?: string; port?: number; password?: string }>('redis');
        const client = new Redis({
          host: redis?.host ?? 'localhost',
          port: redis?.port ?? 6379,
          password: redis?.password,
        });
        // Without a listener an ioredis 'error' event crashes the process.
        const logger = new Logger('EndpointRateLimitRedis');
        client.on('error', (err) => logger.warn(`Redis error: ${err.message}`));
        return client;
      },
    },
    EndpointRateLimitService,
    EndpointRateLimitGuard,
  ],
  exports: [EndpointRateLimitService, EndpointRateLimitGuard],
})
export class EndpointRateLimitModule implements OnApplicationShutdown {
  constructor(
    @Inject(ENDPOINT_RATE_LIMIT_REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}
