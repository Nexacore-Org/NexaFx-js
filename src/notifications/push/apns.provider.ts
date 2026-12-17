import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import * as http2 from 'http2';
import { createPrivateKey, createSign } from 'crypto';
import { DevicePlatform } from '../device-token.entity';
import {
  normalizePushError,
  PushPayload,
  PushProvider,
  PushSendError,
  TransientPushError,
} from './push-provider';

const APNS_ORIGIN = 'https://api.push.apple.com';
const REQUEST_TIMEOUT_MS = 8000;
const TOKEN_TTL_SECONDS = 50 * 60; // refresh well before Apple's 60-minute limit

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

/** APNs HTTP/2 provider using token-based (.p8 / ES256) authentication. */
@Injectable()
export class ApnsProvider implements PushProvider, OnModuleDestroy {
  readonly name = 'apns';
  private authToken = '';
  private tokenExpiresAt = 0;
  private session: http2.ClientHttp2Session | null = null;
  /** Overridable so tests can point at a local HTTP/2 server. */
  origin = APNS_ORIGIN;

  constructor(
    private readonly config: ConfigService,
    // Unused since APNs moved to `http2`; kept so callers need not change.
    private readonly http: HttpService,
  ) {}

  onModuleDestroy(): void {
    this.session?.close();
    this.session = null;
  }

  supports(platform: DevicePlatform): boolean {
    return platform === DevicePlatform.IOS;
  }

  isConfigured(): boolean {
    return !!(
      this.keyId() &&
      this.teamId() &&
      this.bundleId() &&
      this.privateKey()
    );
  }

  async send(token: string, payload: PushPayload): Promise<void> {
    // `aps` is reserved: custom data must not be able to replace the alert.
    const { aps: _reserved, ...data } = payload.data ?? {};
    const body = JSON.stringify({
      ...data,
      aps: {
        alert: { title: payload.title, body: payload.body },
        sound: 'default',
      },
    });

    try {
      let reply = await this.post(token, body);
      if (reply.status === 403 && reply.reason === 'ExpiredProviderToken') {
        this.authToken = '';
        reply = await this.post(token, body);
      }
      if (reply.status !== 200) {
        throw normalizePushError({
          status: reply.status,
          reason: reply.reason,
          message: reply.reason ?? `APNs responded ${reply.status}`,
        });
      }
    } catch (error) {
      if (error instanceof PushSendError) throw error;
      // Connection problems and timeouts are worth another attempt.
      throw new TransientPushError((error as Error).message);
    }
  }

  private connect(): http2.ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) {
      return this.session;
    }
    const session = http2.connect(this.origin);
    const drop = () => {
      if (this.session === session) this.session = null;
    };
    session.on('error', drop);
    session.on('close', drop);
    session.on('goaway', drop);
    this.session = session;
    return session;
  }

  private post(
    token: string,
    body: string,
  ): Promise<{ status: number; reason?: string }> {
    return new Promise((resolve, reject) => {
      const stream = this.connect().request({
        ':method': 'POST',
        ':path': `/3/device/${encodeURIComponent(token)}`,
        authorization: `bearer ${this.getAuthToken()}`,
        'apns-topic': this.bundleId(),
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': '0',
        'content-type': 'application/json',
      });
      let status = 0;
      let raw = '';
      stream.setEncoding('utf8');
      stream.setTimeout(REQUEST_TIMEOUT_MS, () => {
        stream.close(http2.constants.NGHTTP2_CANCEL);
        reject(new Error('APNs request timed out'));
      });
      stream.on('response', (headers) => {
        status = Number(headers[':status']);
      });
      stream.on('data', (chunk: string) => (raw += chunk));
      stream.on('error', reject);
      stream.on('end', () => {
        let reason: string | undefined;
        try {
          reason = raw ? (JSON.parse(raw) as { reason?: string }).reason : undefined;
        } catch {
          reason = undefined;
        }
        resolve({ status, reason });
      });
      stream.end(body);
    });
  }

  private get(groupedKey: string, envKey: string): string {
    return (
      this.config.get<string>(groupedKey) ||
      this.config.get<string>(envKey) ||
      ''
    );
  }

  private keyId(): string {
    return this.get('push.apnsKeyId', 'APNS_KEY_ID');
  }

  private teamId(): string {
    return this.get('push.apnsTeamId', 'APNS_TEAM_ID');
  }

  private bundleId(): string {
    return this.get('push.apnsBundleId', 'APNS_BUNDLE_ID');
  }

  private privateKey(): string {
    return this.get('push.apnsPrivateKey', 'APNS_PRIVATE_KEY');
  }

  private getAuthToken(): string {
    if (this.authToken && Date.now() < this.tokenExpiresAt) {
      return this.authToken;
    }
    const keyId = this.keyId();
    const teamId = this.teamId();
    const privateKey = this.privateKey();
    if (!keyId || !teamId || !privateKey) {
      throw new Error('APNs credentials are missing');
    }

    const now = Math.floor(Date.now() / 1000);
    const header = { alg: 'ES256', kid: keyId };
    const claims = { iss: teamId, iat: now };
    const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(
      JSON.stringify(claims),
    )}`;
    // APNs expects the raw r||s signature, not the default DER encoding.
    const signature = createSign('SHA256')
      .update(signingInput)
      .sign({
        key: createPrivateKey(privateKey),
        dsaEncoding: 'ieee-p1363',
      });

    this.authToken = `${signingInput}.${base64Url(signature)}`;
    this.tokenExpiresAt = Date.now() + TOKEN_TTL_SECONDS * 1000;
    return this.authToken;
  }
}
