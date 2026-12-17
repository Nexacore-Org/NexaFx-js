import { Logger } from '@nestjs/common';
import type { RedisOptions } from 'ioredis';

const MAX_RETRY_DELAY_MS = 30_000;

/** Never returns null: ioredis treats that as "stop reconnecting for good". */
export function redisRetryStrategy(attempts: number): number {
  const delay = Math.min(1000 * 2 ** Math.min(attempts, 15), MAX_RETRY_DELAY_MS);
  return delay - Math.floor(Math.random() * delay * 0.2);
}

/** The one place Redis settings are read: REDIS_URL wins over the parts. */
export function buildRedisOptions(
  env: NodeJS.ProcessEnv = process.env,
): RedisOptions {
  const url = env.REDIS_URL ? new URL(env.REDIS_URL) : null;
  const tls = url?.protocol === 'rediss:' || env.REDIS_TLS === 'true';
  const db = url ? url.pathname.slice(1) : env.REDIS_DB;
  return {
    host: url?.hostname || env.REDIS_HOST || 'localhost',
    port: Number(url?.port || env.REDIS_PORT || 6379),
    username: decodeURIComponent(url?.username ?? '') || env.REDIS_USERNAME,
    password: decodeURIComponent(url?.password ?? '') || env.REDIS_PASSWORD,
    ...(db ? { db: Number(db) } : {}),
    ...(tls ? { tls: {} } : {}),
    retryStrategy: redisRetryStrategy,
    reconnectOnError: (error) => error.message.startsWith('READONLY'),
  };
}

/** Attaches an error listener that logs once per outage. */
export function logRedisOutages(
  client: { on(event: string, listener: (...args: any[]) => void): unknown },
  name: string,
): void {
  const logger = new Logger(`Redis:${name}`);
  let down = false;
  client.on('error', (error: Error) => {
    if (!down) logger.error(`Connection problem: ${error.message}`);
    down = true;
  });
  client.on('ready', () => {
    if (down) logger.log('Reconnected');
    down = false;
  });
}
