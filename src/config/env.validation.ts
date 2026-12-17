import { z } from 'zod';
import { checkSecretHygiene } from './secret-hygiene';
import { parseAllowedOrigins } from './cors';

/**
 * Environment validation schema using Zod
 * All environment variables are validated at application startup
 * Fail-fast approach: Application will not start with invalid configuration
 */

// Hex string validation helper (for wallet encryption key)
const hexStringRegex = /^[0-9a-fA-F]+$/;

export const envSchema = z.object({
  // ============================================
  // Application Configuration
  // ============================================
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z
    .string()
    .transform(Number)
    .pipe(z.number().min(1).max(65535))
    .default(() => 3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  SWAGGER_ENABLED: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),
  // TLS verification for Postgres (issue #1541). Verification is ON unless
  // DB_SSL_REJECT_UNAUTHORIZED=false, which is refused in production.
  DB_SSL_REJECT_UNAUTHORIZED: z.enum(['true', 'false']).optional(),
  // PEM contents or a path to a PEM file for a private/managed-DB CA.
  DB_SSL_CA: z.string().optional(),

  // ============================================
  // Feature flags ("true" enables; default off). Catalog: src/modules/feature-flags/feature-flags.catalog.ts
  // ============================================
  FEATURE_FX_TRADING: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),
  FEATURE_REFERRALS: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),
  FEATURE_BLOCKCHAIN: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),
  FEATURE_TWO_FA: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),
  FEATURE_PUSH_NOTIFICATIONS: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),

  // ============================================
  // Request Body Size Limits (environment-configurable)
  // ============================================
  BODY_LIMIT_JSON: z
    .string()
    .transform(Number)
    .pipe(z.number().min(1).max(100))
    .default(() => 10), // MB
  BODY_LIMIT_URLENCODED: z
    .string()
    .transform(Number)
    .pipe(z.number().min(1).max(100))
    .default(() => 10), // MB

  // ============================================
  // Database Configuration
  // ============================================
  DB_HOST: z.string().min(1, 'DB_HOST is required'),
  DB_PORT: z.string().transform(Number).pipe(z.number().min(1).max(65535)),
  DB_USER: z.string().min(1, 'DB_USER is required'),
  DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required'),
  DB_NAME: z.string().min(1, 'DB_NAME is required'),
  DB_SSL: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),

  // ============================================
  // Payment Provider Configuration
  // ============================================
  PROVIDER_WEBHOOK_SECRET: z
    .string()
    .min(
      32,
      'PROVIDER_WEBHOOK_SECRET must be at least 32 characters for security',
    ),

  // ============================================
  // JWT Configuration
  // ============================================
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters for security'),
  JWT_EXPIRY: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 3600),

  // ============================================
  // Observability Configuration
  // ============================================
  SLOW_QUERY_THRESHOLD_MS: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 1000),

  // ============================================
  // Refresh Token Configuration
  // ============================================
  REFRESH_TOKEN_SECRET: z
    .string()
    .min(
      32,
      'REFRESH_TOKEN_SECRET must be at least 32 characters for security',
    ),
  REFRESH_TOKEN_EXPIRY: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 604800), // 7 days in seconds

  // ============================================
  // OTP Configuration
  // ============================================
  OTP_SECRET: z
    .string()
    .min(32, 'OTP_SECRET must be at least 32 characters for security'),
  OTP_EXPIRY: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 300), // 5 minutes in seconds

  // ============================================
  // Wallet Encryption Configuration
  // ============================================

  // ============================================
  // External Service Credentials
  // ============================================
  // EXTERNAL_API_KEY: z.string().min(1, "EXTERNAL_API_KEY is required"),
  // EXTERNAL_API_URL: z.string().url("EXTERNAL_API_URL must be a valid URL"),
  // EXTERNAL_API_TIMEOUT: z
  //   .string()
  //   .transform(Number)
  //   .pipe(z.number().positive())
  //   .default(() => 30000),

  // ============================================
  // Mail Configuration
  // ============================================
  MAIL_HOST: z.string().min(1, 'MAIL_HOST is required'),
  MAIL_PORT: z.string().transform(Number).pipe(z.number().min(1).max(65535)),
  MAIL_USER: z.string().email('MAIL_USER must be a valid email'),
  MAIL_PASSWORD: z.string().min(1, 'MAIL_PASSWORD is required'),
  MAIL_FROM: z.string().email('MAIL_FROM must be a valid email'),
  MAIL_SECURE: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),

  // ============================================
  // Redis Configuration (optional, for caching/sessions)
  // ============================================
  REDIS_HOST: z.string().optional().default('localhost'),
  REDIS_PORT: z
    .string()
    .transform(Number)
    .pipe(z.number().min(1).max(65535))
    .default(() => 6379),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_USERNAME: z.string().optional(),
  REDIS_DB: z.string().regex(/^\d*$/).optional(),
  REDIS_TLS: z.enum(['true', 'false']).optional(),

  // ============================================
  // Rate Limiting Configuration
  // ============================================
  RATE_LIMIT_WINDOW_MS: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 60000),
  RATE_LIMIT_MAX_REQUESTS: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 100),

  // ============================================
  // Idempotency Configuration
  // ============================================
  IDEMPOTENCY_TTL_HOURS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 24),
  IDEMPOTENCY_CLEANUP_CRON: z
    .string()
    .min(1)
    .default(() => '0 0 * * *'),

  // ============================================
  // Data Archival Configuration
  // ============================================
  ARCHIVE_ENABLED: z
    .string()
    .transform((val) => val === 'true')
    .default(() => true),
  ARCHIVE_THRESHOLD_MONTHS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().min(1).max(120))
    .default(() => 12),
  ARCHIVE_BATCH_SIZE: z
    .string()
    .transform(Number)
    .pipe(z.number().int().min(10).max(5000))
    .default(() => 500),
  ARCHIVE_CRON: z
    .string()
    .min(1)
    .default(() => '0 3 * * *'),
  SUPPORTED_CURRENCIES: z.string().min(1).default('USD,EUR,GBP,NGN'),
  CACHE_EXCHANGE_RATE_TTL_SECONDS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 60),
  CACHE_SUPPORTED_CURRENCIES_TTL_SECONDS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 86400),
  CACHE_ADMIN_STATS_TTL_SECONDS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 60),
  WALLET_BALANCE_CACHE_TTL_SECONDS: z
    .string()
    .transform(Number)
    .pipe(z.number().min(1).max(3600))
    .default(() => 30),
  ADMIN_ALLOWED_IPS: z.string().optional().default(''),
  WEBHOOK_MAX_ATTEMPTS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 5),
  WEBHOOK_BACKOFF_DELAY_MS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 1000),
  WEBHOOK_REPLAY_WINDOW_HOURS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 24),
  /**
   * Retention window for webhook delivery history (#1446). Rows older than this
   * are pruned nightly. Set to 0 to disable pruning.
   */
  WEBHOOK_DELIVERY_RETENTION_DAYS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 30),
  ACTIVITY_FEED_RETENTION_DAYS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 365),
  SCHEDULED_REPORT_RUN_RETENTION_DAYS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 90),
  RATE_ALERT_HISTORY_RETENTION_DAYS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 365),
  TERMS_CURRENT_VERSION: z.string().min(1).default('1.0'),
  BLOCKED_COUNTRIES: z.string().optional().default(''),
  // ============================================
  // External API Configuration
  // ============================================
  EXTERNAL_API_KEY: z.string().optional(),
  EXTERNAL_API_URL: z.string().optional(),
  EXTERNAL_API_TIMEOUT: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 30000),

  // ============================================
  // Push Notification Configuration
  // ============================================
  // Retired legacy key, kept only so existing .env files still validate.
  FCM_SERVER_KEY: z.string().optional(),
  FCM_PROJECT_ID: z.string().optional(),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  APNS_KEY_ID: z.string().optional(),
  APNS_TEAM_ID: z.string().optional(),
  APNS_BUNDLE_ID: z.string().optional(),
  APNS_PRIVATE_KEY: z.string().optional(),

  // ============================================
  // Referral Program
  // ============================================
  REFERRAL_REWARD_AMOUNT: z
    .string()
    .transform(Number)
    .pipe(z.number().nonnegative())
    .default(() => 10),
  REFERRAL_MAX_REFERRALS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 100),
  REFERRAL_PROGRAM_ACTIVE: z
    .string()
    .transform((val) => val === 'true')
    .default(() => true),

  // ============================================
  // Admin Alert Configuration
  // ============================================
  ADMIN_ALERT_EMAIL: z
    .string()
    .email('ADMIN_ALERT_EMAIL must be a valid email')
    .optional(),
  ADMIN_ALERT_SLACK_WEBHOOK_URL: z
    .string()
    .url('ADMIN_ALERT_SLACK_WEBHOOK_URL must be a valid URL')
    .optional(),
  ADMIN_ALERT_RATE_LIMIT_MINUTES: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 15),

  // ============================================
  // AML Monitoring Tuning
  // ============================================
  AML_STRUCTURING_THRESHOLD: z
    .string()
    .transform(Number)
    .pipe(z.number().nonnegative())
    .default(() => 10000),
  AML_STRUCTURING_WINDOW_HOURS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 24),
  AML_STRUCTURING_MIN_COUNT: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 3),
  AML_SMURFING_WINDOW_HOURS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 1),
  AML_SMURFING_MIN_WALLETS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 3),
  AML_SMURFING_VARIANCE_PCT: z
    .string()
    .transform(Number)
    .pipe(z.number().nonnegative())
    .default(() => 5),
  AML_VELOCITY_WINDOW_HOURS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 1),
  AML_VELOCITY_MAX_COUNT: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 10),
  AML_RISK_SCORE_WEIGHT: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 30),
  AML_WATCHLIST_PATH: z
    .string()
    .optional()
    .default(() => ''),
  AML_SCREENING_SIMILARITY_THRESHOLD: z
    .string()
    .transform(Number)
    .pipe(z.number().min(0.5).max(1))
    .default(() => 0.92),

  // ============================================
  // FX / Exchange Rates
  // ============================================
  FX_REVERSAL_WINDOW_MINUTES: z
    .string()
    .transform(Number)
    .pipe(z.number().int().nonnegative())
    .default(() => 5),
  OPEN_EXCHANGE_RATES_API_KEY: z.string().optional(),
  EXCHANGE_RATE_HOST_API_KEY: z.string().optional(),

  // ============================================
  // Wallet Encryption Key (64-char hex, required)
  // ============================================
  WALLET_ENCRYPTION_KEY: z
    .string()
    .length(64, 'WALLET_ENCRYPTION_KEY must be exactly 64 hex characters')
    .regex(
      /^[0-9a-fA-F]{64}$/,
      'WALLET_ENCRYPTION_KEY must be a valid 64-character hex string',
    ),

  // ============================================
  // Swap / FX configuration
  // ============================================
  SWAP_SLIPPAGE_PERCENT: z
    .string()
    .transform(Number)
    .pipe(z.number().positive().max(0.1))
    .default(() => 0.005),

  SWAP_PREVIEW_CACHE_TTL_SECONDS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 30),

  // ============================================
  // Scheduled-jobs / distributed locking
  // ============================================
  PENDING_TX_TIMEOUT_MINUTES: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 30),
  // KYC document storage
  // ============================================
  KYC_STORAGE_HOST: z.string().optional(),

  // ============================================
  // Stellar asset issuers (comma-separated CODE:GADDRESS pairs)
  // ============================================
  STELLAR_ASSET_ISSUERS: z.string().optional(),
  // Auth Rate Limiting
  // ============================================
  THROTTLE_AUTH_LIMIT: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 5),

  // ============================================
  // Stellar Hot Wallet (required — fail-fast on startup)
  // ============================================
  STELLAR_HOT_WALLET_SECRET: z
    .string()
    .min(1, 'STELLAR_HOT_WALLET_SECRET is required'),

  // ============================================
  // CORS / Public URLs
  // ============================================
  // Key for the keyed hash used to detect duplicate KYC document numbers (issue #1535). When unset a
  // key is derived from the primary wallet key, which then cannot be rotated without re-hashing.
  KYC_DOCUMENT_HASH_KEY: z
    .string()
    .optional()
    .refine(
      (v) => !v || v.length >= 32,
      'KYC_DOCUMENT_HASH_KEY must be at least 32 characters when set',
    ),
  // Comma separated list of exact origins. Required when NODE_ENV=production
  // (issue #1540, enforced in validateEnv); `*` is rejected.
  ALLOWED_ORIGINS: z.string().optional().default(''),
  // Four-eyes control: when true, admin status overrides are queued for a second admin's approval.
  ADMIN_DUAL_CONTROL: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),
  APP_URL: z.string().optional(),

  // ============================================
  // AWS / S3 document storage
  // ============================================
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_REGION: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  S3_BUCKET: z.string().optional(),

  // ============================================
  // Biometric authentication (optional shared secret)
  // ============================================
  BIOMETRIC_SECRET: z.string().optional(),

  // ============================================
  // Transaction USD limits (defaults match transaction-limit.service.ts /
  // large-withdrawal.guard.ts; non-numeric input must fail validation)
  // ============================================
  DAILY_LIMIT_USD: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 50000),
  MONTHLY_LIMIT_USD: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 500000),
  SINGLE_TX_LIMIT_USD: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 25000),
  WITHDRAWAL_LARGE_AMOUNT_THRESHOLD_USD: z
    .string()
    .transform(Number)
    .pipe(z.number().positive())
    .default(() => 10000),

  // ============================================
  // Background jobs ("true" disables Bull; read from process.env in app.module)
  // ============================================
  DISABLE_BULL: z
    .string()
    .transform((val) => val === 'true')
    .default(() => false),

  // ============================================
  // Exchange-rate cache TTLs (seconds)
  // ============================================
  EXCHANGE_RATE_CACHE_TTL: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 60),

  // ============================================
  // Admin CSV export storage directory
  // ============================================
  EXPORTS_DIR: z.string().optional(),

  // ============================================
  // KYC per-tier document requirements (JSON map)
  // ============================================
  KYC_TIER_DOCUMENTS: z.string().optional(),

  // ============================================
  // Notification batching ("true" enables; kept a string because
  // NotificationBatchingService compares the value to 'true')
  // ============================================
  NOTIFICATION_BATCHING_ENABLED: z.enum(['true', 'false']).default('true'),
  NOTIFICATION_BATCH_WINDOW_MS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 2000),

  // ============================================
  // OpenTelemetry tracing
  // ============================================
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  OTEL_SERVICE_NAME: z.string().optional(),

  // ============================================
  // WebSocket rate-stream replay protection (ms)
  // ============================================
  RATE_REPLAY_WINDOW_MS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 300000),

  // ============================================
  // Redis connection URL (used by the Redis adapter)
  // ============================================
  REDIS_URL: z.string().optional(),

  // ============================================
  // Request timeout middleware (ms)
  // ============================================
  REQUEST_TIMEOUT_MS: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 30000),

  // ============================================
  // Stellar network / Horizon
  // ============================================
  STELLAR_HORIZON_URL: z.string().optional(),
  STELLAR_NETWORK: z.string().optional(),

  // ============================================
  // Wallet encryption key version (positive integer)
  // ============================================
  WALLET_ENCRYPTION_KEY_VERSION: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 1),

  // ============================================
  // Webhook delivery caps
  // ============================================
  WEBHOOK_MAX_ENDPOINTS_PER_USER: z
    .string()
    .transform(Number)
    .pipe(z.number().int().positive())
    .default(() => 10),
});

export type EnvConfig = z.infer<typeof envSchema>;

/**
 * Validates environment variables and returns typed config
 * Throws detailed error if validation fails
 * This ensures fail-fast behavior on startup
 */
/**
 * Rejects secrets that satisfy the Zod length/shape rules but are unsafe
 * (issue #1543): duplicated across variables (any environment), and
 * placeholders from .env.example or low-entropy values (production only;
 * a warning elsewhere so local setup from .env.example still works).
 */
function assertSecretHygiene(parsed: EnvConfig): void {
  const { errors, productionErrors } = checkSecretHygiene(parsed);
  const fatal =
    parsed.NODE_ENV === 'production'
      ? [...errors, ...productionErrors]
      : errors;

  if (fatal.length > 0) {
    throw new Error(`Environment validation failed:\n${fatal.join('\n')}`);
  }
  if (parsed.NODE_ENV !== 'production') {
    for (const message of productionErrors) {
      console.warn(`[env] ${message} (rejected when NODE_ENV=production)`);
    }
  }
}

/**
 * Cross-field production checks that do not fit a single-key Zod rule.
 * - ALLOWED_ORIGINS must be set and valid in production (issue #1540).
 * - DB_SSL_REJECT_UNAUTHORIZED=false is refused in production (issue #1541).
 */
function assertProductionOrigins(
  nodeEnv: string,
  allowedOrigins: string,
): void {
  const origins = parseAllowedOrigins(allowedOrigins); // also rejects "*" / invalid entries
  if (nodeEnv === 'production' && origins.length === 0) {
    throw new Error(
      'Environment validation failed:\nALLOWED_ORIGINS: required when NODE_ENV=production (comma separated list of exact origins)',
    );
  }
}

function assertProductionDbSsl(
  nodeEnv: string,
  dbSsl: boolean,
  rejectUnauthorized: string | undefined,
): void {
  if (nodeEnv === 'production' && dbSsl && rejectUnauthorized === 'false') {
    throw new Error(
      'Environment validation failed:\nDB_SSL_REJECT_UNAUTHORIZED: must not be "false" when NODE_ENV=production',
    );
  }
}

export function validateEnv(config: Record<string, unknown>): EnvConfig {
  try {
    const parsed = envSchema.parse(config);
    assertSecretHygiene(parsed);
    assertProductionOrigins(parsed.NODE_ENV, parsed.ALLOWED_ORIGINS);
    assertProductionDbSsl(
      parsed.NODE_ENV,
      parsed.DB_SSL,
      parsed.DB_SSL_REJECT_UNAUTHORIZED,
    );
    return parsed;
  } catch (error) {
    if (error instanceof z.ZodError) {
      const errorMessages = error.issues.map(
        (issue) => `${issue.path.join('.')}: ${issue.message}`,
      );
      throw new Error(
        `Environment validation failed:\n${errorMessages.join('\n')}`,
      );
    }
    throw error;
  }
}

/**
 * Validates that the wallet encryption key is valid hex
 * Additional validation beyond schema checks
 */
export function validateWalletEncryptionKey(key: string): boolean {
  return hexStringRegex.test(key) && key.length === 64;
}
