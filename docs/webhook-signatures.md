# Verifying webhook deliveries

NexaFx signs every delivery with the endpoint secret generated at endpoint
creation. That secret is returned **once** in the `POST /webhooks/endpoints`
response; list/get never return it. Treat it like a password.

## Headers

| Header | Value |
| --- | --- |
| `X-Nexafx-Timestamp` | Unix time in milliseconds when the request was signed |
| `X-Nexafx-Signature` | `hex(HMAC-SHA256(secret, timestamp + "." + rawBody))` |
| `X-Nexafx-Legacy-Signature` | `hex(HMAC-SHA256(secret, rawBody))` (migration window only) |
| `X-Nexafx-Delivery-Id` | Stable id of the delivery row; identical across retries |
| `X-Nexafx-Event` | Event name (e.g. `transfer.completed`) |
| `X-Nexafx-Attempt` | 1-based attempt number for this delivery |

`X-Nexafx-Signature` is the authoritative header. The legacy header lets
existing receivers keep verifying during the migration; new receivers should
use the timestamped signature.

## Verification (Node.js)

Use the **raw request body**, before JSON parsing or reserialisation:

```js
const crypto = require('crypto');

const MAX_AGE_MS = 5 * 60 * 1000;

function verify(rawBody, headers, secret) {
  const timestamp = headers['x-nexafx-timestamp'];
  const signature = headers['x-nexafx-signature'];
  if (!timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Date.now() - Number(timestamp)) > MAX_AGE_MS) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

Reject stale timestamps (the example uses five minutes) to prevent replay of a
captured delivery. Return a non-2xx response quickly if verification fails.

## Deduplicating retries

Deliveries are at-least-once: a retry can re-send an event the receiver already
processed. Every request carries a stable `X-Nexafx-Delivery-Id` header (also
repeated as `id` in the JSON body), and the signed body is byte-stable across
attempts, so receivers can dedupe on it:

```js
const seen = new Set(); // use a durable store in production

function handle(rawBody, headers) {
  const deliveryId = headers['x-nexafx-delivery-id'];
  if (!deliveryId) return respond(400);
  if (seen.has(deliveryId)) return respond(200); // already processed
  // process the event, then record the id
  seen.add(deliveryId);
  return respond(200);
}
```

Record the id only after the event has been processed successfully so a crash
mid-processing still allows the retry to be handled.

## Transport hardening

The delivery worker resolves both A and AAAA records immediately before each
send, rejects private, loopback, link-local, unique-local, IPv4-mapped, CGNAT
and similar addresses, and connects **only** to the validated IP via a pinned
`lookup` callback. Redirects are not followed (`maxRedirects: 0`), so a public
host cannot 302 the request to a metadata endpoint. A 3xx response is treated
as a delivery failure.
