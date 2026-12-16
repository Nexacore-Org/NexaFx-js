import { FxService } from './fx.service';

const apply = (spreadPercent: number) =>
  (FxService.prototype as any).applySpread.call(
    {
      pairRepo: { findOne: jest.fn().mockResolvedValue({ spreadPercent }) },
      logger: { error: jest.fn() },
    },
    100,
    'USD',
    'NGN',
  );

describe('FxService spread', () => {
  it('treats the stored value as a fraction', async () => {
    await expect(apply(0.005)).resolves.toBe(99.5);
  });

  it.each([2.5, 1, -0.1, Number.NaN])('refuses a spread of %p', async (bad) => {
    await expect(apply(bad)).rejects.toMatchObject({ status: 422 });
  });
});
