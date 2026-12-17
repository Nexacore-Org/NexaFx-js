import { WebhooksListener } from './webhooks.listener';

describe('WebhooksListener dispute and failure events', () => {
  const make = () => {
    const service = { dispatchEvent: jest.fn() };
    return { service, listener: new WebhooksListener(service as any) };
  };

  it('forwards a failed transfer to the sender under the catalog name', async () => {
    const { service, listener } = make();
    await listener.onTransactionFailed({ senderId: 'u1', receiverId: 'u2' });
    expect(service.dispatchEvent).toHaveBeenCalledWith(
      'transaction.failed',
      ['u1'],
      expect.any(Object),
    );
  });

  it.each([
    ['onDisputeOpened', 'dispute.opened'],
    ['onDisputeResolved', 'dispute.resolved'],
  ] as const)('%s dispatches %s', async (method, name) => {
    const { service, listener } = make();
    await listener[method]({ userId: 'u1' });
    expect(service.dispatchEvent).toHaveBeenCalledWith(
      name,
      ['u1'],
      expect.any(Object),
    );
  });
});
