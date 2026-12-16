import { buildCorsOptions, parseAllowedOrigins } from './cors';

/**
 * CORS for WebSocket gateways, using the same allowlist policy as `buildCorsOptions`.
 * Resolved per request because gateway decorators run before configuration is loaded.
 */
export const wsCorsOptions = {
  credentials: true,
  origin(origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void): void {
    const options = buildCorsOptions(
      parseAllowedOrigins(process.env.ALLOWED_ORIGINS),
      process.env.NODE_ENV,
    );
    if (typeof options.origin === 'function') options.origin(origin, cb);
    else cb(null, !origin);
  },
};
