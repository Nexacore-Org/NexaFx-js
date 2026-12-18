/**
 * Issue #1290 — single source of truth for Postgres connection options,
 * shared between the running application (via configuration.ts /
 * app.module.ts's TypeOrmModule.forRootAsync) and the CLI migration/seed
 * path (src/database/data-source.ts). Both previously derived connection
 * settings independently from raw process.env.DB_*, and only the app path
 * handled DB_SSL — migrations/seeds could silently run against a
 * differently-configured (e.g. non-TLS) connection than the app itself.
 *
 * Reads directly from process.env rather than through Nest's ConfigService
 * because data-source.ts runs as a plain TypeORM CLI script outside of any
 * Nest DI context.
 */

import { readFileSync } from 'fs';

export interface PostgresConnectionOptions {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  ssl: false | { rejectUnauthorized: boolean; ca?: string };
  extra?: {
    max?: number;
    min?: number;
    idleTimeoutMillis?: number;
    connectionTimeoutMillis?: number;
  };
}

/**
 * Issue #1541: TLS to Postgres is verified by default. `DB_SSL_CA` accepts PEM
 * contents or a path to a PEM file (for managed databases with a private CA);
 * `DB_SSL_REJECT_UNAUTHORIZED=false` is an explicit, non-production escape hatch
 * (env.validation.ts refuses it when NODE_ENV=production).
 */
function resolveCa(value: string | undefined): string | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;
  if (raw.includes('-----BEGIN')) return raw.replace(/\\n/g, '\n');
  return readFileSync(raw, 'utf8');
}

export function buildPostgresConnectionOptions(): PostgresConnectionOptions {
  const sslEnabled = process.env.DB_SSL === 'true';
  const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';
  const ca = sslEnabled ? resolveCa(process.env.DB_SSL_CA) : undefined;

  const poolMax = parseInt(process.env.DB_POOL_MAX || '', 10);
  const poolMin = parseInt(process.env.DB_POOL_MIN || '', 10);
  const poolIdle = parseInt(process.env.DB_POOL_IDLE_TIMEOUT_MS || '', 10);
  const poolAcquire = parseInt(process.env.DB_POOL_ACQUIRE_TIMEOUT_MS || '', 10);

  return {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME || 'nexafx_dev',
    ssl: sslEnabled ? { rejectUnauthorized, ...(ca ? { ca } : {}) } : false,
    extra: {
      ...(Number.isFinite(poolMax) ? { max: poolMax } : {}),
      ...(Number.isFinite(poolMin) ? { min: poolMin } : {}),
      ...(Number.isFinite(poolIdle) ? { idleTimeoutMillis: poolIdle } : {}),
      ...(Number.isFinite(poolAcquire) ? { connectionTimeoutMillis: poolAcquire } : {}),
    },
  };
}
