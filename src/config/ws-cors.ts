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

/**
 * CORS headers do not stop a WebSocket upgrade, so the handshake is refused
 * here too. Clients without an Origin header (not browsers) are unaffected.
 */
export function wsAllowRequest(
  req: { headers: { origin?: string } },
  cb: (err: string | null | undefined, success: boolean) => void,
): void {
  const origin = req.headers.origin;
  if (!origin) return cb(null, true);
  wsCorsOptions.origin(origin, (error, allow) => {
    const ok = !error && allow === true;
    cb(ok ? null : 'Origin not allowed', ok);
  });
}
