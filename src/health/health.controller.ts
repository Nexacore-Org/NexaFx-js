import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { HealthService } from './health.service';
import { RedisHealthService } from './redis-health.service';

// Probes carry no JWT and must not be rate limited (issue #1402).
@Public()
@SkipThrottle()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthService,
    private readonly redis: RedisHealthService,
  ) {}

  @Get('ready')
  async ready() {
    const redis = await this.redis.check();
    if (redis.status === 'down') {
      throw new ServiceUnavailableException({ redis });
    }
    return { redis };
  }

  @Get()
  async check() {
    const result = await this.health.check();
    if (result.status !== 'healthy') {
      throw new ServiceUnavailableException(result);
    }
    return result;
  }
}
