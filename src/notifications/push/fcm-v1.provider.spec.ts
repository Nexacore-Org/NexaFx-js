import { generateKeyPairSync } from 'crypto';
import { of } from 'rxjs';
import { FcmV1Provider } from './fcm-v1.provider';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = JSON.stringify({
  client_email: 'svc@example.test',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  project_id: 'demo',
});

describe('FcmV1Provider', () => {
  it('shares one OAuth exchange and sets timeouts', async () => {
    const http = {
      post: jest.fn((url: string) =>
        of({ data: url.includes('oauth2') ? { access_token: 'a' } : {} }),
      ),
    };
    const provider = new FcmV1Provider(
      {
        get: (key: string) =>
          key === 'push.fcmServiceAccountJson' ? account : undefined,
      } as any,
      http as any,
    );

    await Promise.all(
      ['1', '2', '3'].map((t) => provider.send(t, { title: 't', body: 'b' })),
    );

    const calls = http.post.mock.calls as unknown as Array<
      [string, unknown, { timeout: number }]
    >;
    expect(calls.filter(([url]) => url.includes('oauth2'))).toHaveLength(1);
    expect(calls.every(([, , options]) => options.timeout > 0)).toBe(true);
  });
});
