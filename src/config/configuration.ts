/**
 * Configuration factory that structures validated env vars
 * into logical groups for easy access throughout the app
 *
 * Groups:
 * - app: Application settings (port, environment)
 * - limits: Request body size limits
 * - database: Database connection settings
 * - jwt: JWT authentication settings
 * - refreshToken: Refresh token settings
 * - otp: One-time password settings
 * - wallet: Wallet encryption settings
 * - externalApi: External API credentials
 * - mail: Email/SMTP settings
 * - redis: Redis cache settings
 * - rateLimit: Rate limiting settings
 */
import { buildPostgresConnectionOptions } from './database-options';

export interface CurrencyMetadata {
  code: string;
  symbol: string;
  decimalPlaces: number;
  flagEmoji: string;
}

const DEFAULT_CURRENCY_METADATA: Record<
  string,
  Omit<CurrencyMetadata, 'code'>
> = {
  USD: { symbol: '$', decimalPlaces: 2, flagEmoji: '🇺🇸' },
  EUR: { symbol: '€', decimalPlaces: 2, flagEmoji: '🇪🇺' },
  GBP: { symbol: '£', decimalPlaces: 2, flagEmoji: '🇬🇧' },
  NGN: { symbol: '₦', decimalPlaces: 2, flagEmoji: '🇳🇬' },
};

/**
 * Parses CURRENCY_METADATA (e.g. "XLM:*,7,🌟;USD:$,2,🇺🇸") into a map keyed
 * by uppercase currency code. Falls back to built-in defaults for known codes
 * and sensible placeholders for env-added currencies.
 */
function parseCurrencyMetadata(
  supportedCurrencies: string[],
): Record<string, CurrencyMetadata> {
  const overrides: Record<string, Partial<CurrencyMetadata>> = {};
  const raw = process.env.CURRENCY_METADATA || '';
  for (const entry of raw.split(';')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const [codePart, symbolPart, decimalsPart, flagPart] = trimmed.split(':');
    const code = (codePart || '').trim().toUpperCase();
    if (!code) continue;
    const decimalPlaces = parseInt(decimalsPart || '', 10);
    overrides[code] = {
      symbol: symbolPart?.trim() || undefined,
      decimalPlaces: Number.isNaN(decimalPlaces) ? undefined : decimalPlaces,
      flagEmoji: flagPart?.trim() || undefined,
    };
  }

  const metadata: Record<string, CurrencyMetadata> = {};
  for (const code of supportedCurrencies) {
    const defaults = DEFAULT_CURRENCY_METADATA[code];
    const override = overrides[code] || {};
    metadata[code] = {
      code,
      symbol: override.symbol ?? defaults?.symbol ?? code,
      decimalPlaces: override.decimalPlaces ?? defaults?.decimalPlaces ?? 2,
      flagEmoji: override.flagEmoji ?? defaults?.flagEmoji ?? '',
    };
  }
  return metadata;
}

export default () => {
  // WALLET_ENCRYPTION_KEY is required and validated by Zod in env.validation.ts
  const walletKey = process.env.WALLET_ENCRYPTION_KEY!;
  const dbConnection = buildPostgresConnectionOptions();

  const nodeEnv = process.env.NODE_ENV || 'development';
  const port = parseInt(process.env.PORT || '3000', 10);
  const swaggerEnabled = process.env.SWAGGER_ENABLED === 'true';
  const bodyLimitJson = parseInt(process.env.BODY_LIMIT_JSON || '10', 10);
  const bodyLimitUrlencoded = parseInt(
    process.env.BODY_LIMIT_URLENCODED || '10',
    10,
  );
  const idempotencyTtlHours = parseInt(
    process.env.IDEMPOTENCY_TTL_HOURS || '24',
    10,
  );
  const dbPort = parseInt(process.env.DB_PORT || '5432', 10);
  const jwtExpiry = parseInt(process.env.JWT_EXPIRY || '3600', 10);
  const slowQueryThresholdMs = parseInt(
    process.env.SLOW_QUERY_THRESHOLD_MS || '1000',
    10,
  );
  const refreshTokenExpiry = parseInt(
    process.env.REFRESH_TOKEN_EXPIRY || '604800',
    10,
  );
  const otpExpiry = parseInt(process.env.OTP_EXPIRY || '300', 10);
  const externalApiTimeout = parseInt(
    process.env.EXTERNAL_API_TIMEOUT || '30000',
    10,
  );
  const mailPort = parseInt(process.env.MAIL_PORT || '587', 10);
  const redisPort = parseInt(process.env.REDIS_PORT || '6379', 10);
  const rateLimitWindowMs = parseInt(
    process.env.RATE_LIMIT_WINDOW_MS || '60000',
    10,
  );
  const rateLimitMaxRequests = parseInt(
    process.env.RATE_LIMIT_MAX_REQUESTS || '100',
    10,
  );
  const archiveThresholdMonths = parseInt(
    process.env.ARCHIVE_THRESHOLD_MONTHS || '12',
    10,
  );
  const archiveBatchSize = parseInt(
    process.env.ARCHIVE_BATCH_SIZE || '500',
    10,
  );
  const supportedCurrencies = (
    process.env.SUPPORTED_CURRENCIES || 'USD,EUR,GBP,NGN'
  )
    .split(',')
    .map((currency) => currency.trim().toUpperCase())
    .filter(Boolean);
  const currencyMetadata = parseCurrencyMetadata(supportedCurrencies);
  const cacheExchangeRateTtlSeconds = parseInt(
    process.env.CACHE_EXCHANGE_RATE_TTL_SECONDS || '60',
    10,
  );
  const cacheSupportedCurrenciesTtlSeconds = parseInt(
    process.env.CACHE_SUPPORTED_CURRENCIES_TTL_SECONDS || '86400',
    10,
  );
  const cacheAdminStatsTtlSeconds = parseInt(
    process.env.CACHE_ADMIN_STATS_TTL_SECONDS || '60',
    10,
  );
  const adminAllowedIps = (process.env.ADMIN_ALLOWED_IPS || '')
    .split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);
  const webhookMaxAttempts = parseInt(
    process.env.WEBHOOK_MAX_ATTEMPTS || '5',
    10,
  );
  const webhookBackoffDelayMs = parseInt(
    process.env.WEBHOOK_BACKOFF_DELAY_MS || '1000',
    10,
  );
  const webhookReplayWindowHours = parseInt(
    process.env.WEBHOOK_REPLAY_WINDOW_HOURS || '24',
    10,
  );
  const blockedCountries = (process.env.BLOCKED_COUNTRIES || '')
    .split(',')
    .map((country) => country.trim().toUpperCase())
    .filter(Boolean);

  return {
    // Application settings
    app: {
      nodeEnv,
      port,
      swaggerEnabled,
      isProduction: nodeEnv === 'production',
      isDevelopment: nodeEnv === 'development',
      isTest: nodeEnv === 'test',
    },

    // Request body size limits (in bytes)
    limits: {
      json: bodyLimitJson * 1024 * 1024,
      urlencoded: bodyLimitUrlencoded * 1024 * 1024,
    },

    // Database configuration (validated via Zod in env.validation.ts).
    // Connection fields come from the same buildPostgresConnectionOptions()
    // helper used by src/database/data-source.ts, so the running app and the
    // CLI migration/seed path can't silently diverge (issue #1290).
    database: {
      ...dbConnection,
      url: `postgresql://${process.env.DB_USER!}:${process.env.DB_PASSWORD!}@${process.env.DB_HOST!}:${dbPort}/${process.env.DB_NAME!}`,
    },

    // JWT configuration
    jwt: {
      secret: process.env.JWT_SECRET || '',
      expiry: jwtExpiry,
    },

    // Observability configuration
    slowQueryThresholdMs,

    // Refresh token configuration
    refreshToken: {
      secret: process.env.REFRESH_TOKEN_SECRET || '',
      expiry: refreshTokenExpiry,
    },

    // OTP configuration
    otp: {
      secret: process.env.OTP_SECRET || '',
      expiry: otpExpiry,
    },

    // Wallet encryption configuration
    wallet: {
      encryptionKey: walletKey,
      encryptionKeyVersion: process.env.WALLET_ENCRYPTION_KEY_VERSION,
    },

    // External API configuration
    externalApi: {
      key: process.env.EXTERNAL_API_KEY || '',
      url: process.env.EXTERNAL_API_URL || '',
      timeout: externalApiTimeout,
    },

    // Mail configuration
    mail: {
      host: process.env.MAIL_HOST || '',
      port: mailPort,
      user: process.env.MAIL_USER || '',
      password: process.env.MAIL_PASSWORD || '',
      from: process.env.MAIL_FROM || '',
      secure: process.env.MAIL_SECURE === 'true',
    },

    // Redis configuration
    redis: {
      host: process.env.REDIS_HOST || 'localhost',
      port: redisPort,
      password: process.env.REDIS_PASSWORD,
    },

    // Rate limiting configuration
    rateLimit: {
      windowMs: rateLimitWindowMs,
      maxRequests: rateLimitMaxRequests,
    },

    // Idempotency configuration
    idempotency: {
      ttlHours: idempotencyTtlHours,
      cleanupCron: process.env.IDEMPOTENCY_CLEANUP_CRON || '0 0 * * *',
    },

    // Data archival configuration
    archive: {
      enabled: (process.env.ARCHIVE_ENABLED || 'true') === 'true',
      thresholdMonths: archiveThresholdMonths,
      batchSize: archiveBatchSize,
      cron: process.env.ARCHIVE_CRON || '0 3 * * *',
    },

    cache: {
      exchangeRateTtlSeconds: cacheExchangeRateTtlSeconds,
      supportedCurrenciesTtlSeconds: cacheSupportedCurrenciesTtlSeconds,
      adminStatsTtlSeconds: cacheAdminStatsTtlSeconds,
      defaultTtlSeconds: cacheExchangeRateTtlSeconds,
    },

    currencies: {
      supported: supportedCurrencies,
      metadata: currencyMetadata,
    },

    security: {
      adminAllowedIps,
    },

    webhooks: {
      maxAttempts: webhookMaxAttempts,
      backoffDelayMs: webhookBackoffDelayMs,
      replayWindowHours: webhookReplayWindowHours,
    },

    // Terms and conditions configuration
    terms: {
      currentVersion: process.env.TERMS_CURRENT_VERSION || '1.0',
    },

    // Compliance / geo-blocking configuration
    compliance: {
      blockedCountries,
    },

    // Push notification configuration
    push: {
      // The legacy server key is no longer used to deliver FCM messages.
      fcmServerKey: process.env.FCM_SERVER_KEY || '',
      fcmProjectId: process.env.FCM_PROJECT_ID || '',
      fcmServiceAccountJson: process.env.FCM_SERVICE_ACCOUNT_JSON || '',
      apnsKeyId: process.env.APNS_KEY_ID || '',
      apnsTeamId: process.env.APNS_TEAM_ID || '',
      apnsBundleId: process.env.APNS_BUNDLE_ID || '',
      apnsPrivateKey: process.env.APNS_PRIVATE_KEY || '',
    },

    // Referral program configuration
    referral: {
      rewardAmount: parseFloat(process.env.REFERRAL_REWARD_AMOUNT || '10'),
      maxReferrals: parseInt(process.env.REFERRAL_MAX_REFERRALS || '100', 10),
      programActive: (process.env.REFERRAL_PROGRAM_ACTIVE || 'true') === 'true',
      rewardCurrency: (
        process.env.REFERRAL_REWARD_CURRENCY || 'USD'
      ).toUpperCase(),
      refereeRewardAmount: parseFloat(
        process.env.REFERRAL_REFEREE_REWARD_AMOUNT || '0',
      ),
      qualifyingA

/* … truncated 4626 chars — edit only what you need near the top … */
