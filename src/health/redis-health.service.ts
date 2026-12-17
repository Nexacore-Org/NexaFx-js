import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { buildRedisOptions } from '../config/redis.config';

const PING_TIMEOUT_MS = 2000;

/** Readiness only: a Redis outage must not restart an otherwise live pod. */
@Injectable()
export class RedisHealthService implements OnModuleDestroy {
  private client: Redis | null = null;

  async check(): Promise<{ status: 'up' | 'down' | 'disabled' }> {
    if (process.env.DISABLE_BULL === 'true') return { status: 'disabled' };
    if (!this.client) {
      this.client = new Redis({
        ...buildRedisOptions(),
        maxRetriesPerRequest: 1,
      });
      this.client.on('error', () => undefined);
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.client.ping(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('ping timeout')),
            PING_TIMEOUT_MS,
          );
        }),
      ]);
      return { status: 'up' };
    } catch {
      return { status: 'down' };
    } finally {
      clearTimeout(timer);
    }
  }

  onModuleDestroy(): void {
    this.client?.disconnect();
  }
}
