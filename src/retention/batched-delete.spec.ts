import { deleteInBatches } from './batched-delete';

describe('deleteInBatches', () => {
  it('stops after a short batch', async () => {
    const deleteBatch = jest
      .fn()
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(3);

    await expect(deleteInBatches(deleteBatch, { batchSize: 10 })).resolves.toBe(
      13,
    );
    expect(deleteBatch).toHaveBeenCalledTimes(2);
  });

  it('stops when the time budget is spent', async () => {
    let clock = 0;
    const deleteBatch = jest.fn(async () => {
      clock += 40;
      return 10;
    });

    await deleteInBatches(deleteBatch, {
      batchSize: 10,
      timeBudgetMs: 100,
      now: () => clock,
    });

    expect(deleteBatch).toHaveBeenCalledTimes(3);
  });
});
