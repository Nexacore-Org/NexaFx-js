import { ReferralQualificationListener } from './referral-qualification.listener';

describe('ReferralQualificationListener', () => {
  const referral = { id: 'r1', referrerId: 'a', referredId: 'b' };

  function make(options: { pending?: unknown; ips?: unknown[] } = {}) {
    const referrals = {
      findPendingByReferee: jest
        .fn()
        .mockResolvedValue('pending' in options ? options.pending : referral),
      qualifyReferral: jest.fn(),
      rewardReferral: jest.fn(),
    };
    const listener = new ReferralQualificationListener(
      referrals as any,
      { get: jest.fn() } as any,
      { getRate: jest.fn() } as any,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ currency: 'USD', amount: 50 }),
      } as any,
      { find: jest.fn().mockResolvedValue(options.ips ?? []) } as any,
    );
    return { listener, referrals };
  }

  it('qualifies on the first qualifying transaction', async () => {
    const { listener, referrals } = make();
    await listener.handle({ transactionId: 't1', userId: 'b' });
    expect(referrals.qualifyReferral).toHaveBeenCalledWith('r1');
  });

  it('ignores a later transaction once nothing is pending', async () => {
    const { listener, referrals } = make({ pending: null });
    await listener.handle({ transactionId: 't2', userId: 'b' });
    expect(referrals.qualifyReferral).not.toHaveBeenCalled();
  });

  it('ignores a transfer between the pair', async () => {
    const { listener, referrals } = make();
    await listener.handle({
      transactionId: 't1',
      senderId: 'b',
      receiverId: 'a',
    });
    expect(referrals.qualifyReferral).not.toHaveBeenCalled();
  });

  it('holds a referral when both used the same IP', async () => {
    const { listener, referrals } = make({
      ips: [
        { userId: 'a', ipAddress: '203.0.113.5' },
        { userId: 'b', ipAddress: '203.0.113.5' },
      ],
    });
    await listener.handle({ transactionId: 't1', userId: 'b' });
    expect(referrals.qualifyReferral).not.toHaveBeenCalled();
  });
});
