import { DevicePlatform } from '../device-token.entity';
import { InvalidDeviceTokenError, TransientPushError } from './push-provider';
import { PushDeliveryProcessor } from './push-delivery.processor';
import { PushNotificationService } from './push.service';

function make(send: jest.Mock) {
  const tokens = [
    { id: '1', userId: 'u', token: 'token-one', platform: DevicePlatform.IOS },
    { id: '2', userId: 'u', token: 'token-two', platform: DevicePlatform.IOS },
  ];
  const repo = {
    find: jest.fn(({ where }: any) =>
      Promise.resolve(
        where.id
          ? tokens.filter((t) => where.id.value.includes(t.id))
          : tokens,
      ),
    ),
    delete: jest.fn(),
    update: jest.fn(),
  };
  const provider = {
    supports: () => true,
    isConfigured: () => true,
    send,
  };
  const service = new PushNotificationService(
    repo as any,
    {} as any,
    {} as any,
    undefined,
    provider as any,
    provider as any,
  );
  return { service, repo };
}

const payload = { title: 't', body: 'b' };

describe('per-device push delivery', () => {
  it('retries only the device named by the job', async () => {
    const send = jest.fn().mockRejectedValue(new TransientPushError('503'));
    const { service } = make(send);
    const processor = new PushDeliveryProcessor(service);

    await expect(
      processor.deliver({
        data: { userId: 'u', tokenId: '2', payload, dedupeKey: 'k' },
      } as any),
    ).rejects.toBeInstanceOf(TransientPushError);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('token-two', payload);
  });

  it('removes an invalid token without asking for a retry', async () => {
    const send = jest
      .fn()
      .mockRejectedValue(new InvalidDeviceTokenError('gone'));
    const { service, repo } = make(send);

    await expect(service.sendToUser('u', payload, ['1'])).resolves.toEqual([
      expect.objectContaining({ success: false }),
    ]);
    expect(repo.delete).toHaveBeenCalledWith({ token: 'token-one' });
  });

  it('bumps lastUsedAt once for all delivered devices', async () => {
    const { service, repo } = make(jest.fn());
    await service.sendToUser('u', payload);
    expect(repo.update).toHaveBeenCalledTimes(1);
  });
});
