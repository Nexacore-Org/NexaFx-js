import { ReconciliationService } from './reconciliation.service';

function build(balance: string, rows: object[], archived = jest.fn().mockResolvedValue([])) {
  const txRepo = { find: jest.fn().mockResolvedValue(rows) };
  const walletRepo = { findOneBy: jest.fn().mockResolvedValue({ balance }) };
  const service = new ReconciliationService(txRepo as never, walletRepo as never, { query: archived } as never);
  const warn = jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
  return { service, warn, walletRepo };
}

const deposit = { receiverId: 'a', senderId: 'a', amount: '10', fee: '1', metadata: { type: 'deposit' } };

describe('ReconciliationService', () => {
  it('nets the deposit fee and tolerates a 0.01 difference', async () => {
    const { service, warn } = build('9.01', [deposit]);
    await service.reconcileAccount('a', 'USD');
    expect(warn).not.toHaveBeenCalled();
  });

  it('alerts above the tolerance', async () => {
    const { service, warn } = build('9.011', [deposit]);
    await service.reconcileAccount('a', 'USD');
    expect(warn).toHaveBeenCalled();
  });

  it('ignores a missing archive table but rethrows other errors', async () => {
    const missing = jest.fn().mockRejectedValue({ code: '42P01' });
    await expect(build('9', [deposit], missing).service.reconcileAccount('a', 'USD')).resolves.toBeUndefined();

    const denied = jest.fn().mockRejectedValue({ code: '42501' });
    await expect(build('9', [deposit], denied).service.reconcileAccount('a', 'USD')).rejects.toEqual({ code: '42501' });
  });
});
