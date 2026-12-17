import { generateKeyPairSync } from 'crypto';
import * as http2 from 'http2';
import type { AddressInfo } from 'net';
import { ApnsProvider } from './apns.provider';
import { InvalidDeviceTokenError, TransientPushError } from './push-provider';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const values: Record<string, string> = {
  'push.apnsKeyId': 'KEY',
  'push.apnsTeamId': 'TEAM',
  'push.apnsBundleId': 'com.example.app',
  'push.apnsPrivateKey': privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString(),
};

describe('ApnsProvider over HTTP/2', () => {
  let server: http2.Http2Server;
  let provider: ApnsProvider;
  let replies: Array<{ status: number; reason?: string }>;
  let requests: Array<{ headers: http2.IncomingHttpHeaders; body: string }>;

  beforeEach(async () => {
    replies = [];
    requests = [];
    server = http2.createServer();
    server.on('stream', (stream, headers) => {
      let body = '';
      stream.on('data', (chunk) => (body += chunk));
      stream.on('end', () => {
        requests.push({ headers, body });
        const reply = replies.shift() ?? { status: 200 };
        stream.respond({ ':status': reply.status });
        stream.end(reply.reason ? JSON.stringify({ reason: reply.reason }) : '');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    provider = new ApnsProvider(
      { get: (key: string) => values[key] } as any,
      {} as any,
    );
    provider.origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    provider.onModuleDestroy();
    await new Promise((resolve) => server.close(resolve));
  });

  it('sends an alert push and keeps data from replacing aps', async () => {
    await provider.send('abc', {
      title: 't',
      body: 'b',
      data: { aps: 'x', id: '1' },
    });

    expect(requests[0]!.headers['apns-push-type']).toBe('alert');
    const body = JSON.parse(requests[0]!.body);
    expect(body.aps.alert).toEqual({ title: 't', body: 'b' });
    expect(body.id).toBe('1');
  });

  it('flags an unregistered device', async () => {
    replies = [{ status: 410, reason: 'Unregistered' }];
    await expect(
      provider.send('abc', { title: 't', body: 'b' }),
    ).rejects.toBeInstanceOf(InvalidDeviceTokenError);
  });

  it('treats 429 as transient', async () => {
    replies = [{ status: 429, reason: 'TooManyRequests' }];
    await expect(
      provider.send('abc', { title: 't', body: 'b' }),
    ).rejects.toBeInstanceOf(TransientPushError);
  });

  it('refreshes an expired provider token once', async () => {
    replies = [{ status: 403, reason: 'ExpiredProviderToken' }];
    await provider.send('abc', { title: 't', body: 'b' });
    expect(requests).toHaveLength(2);
  });
});
