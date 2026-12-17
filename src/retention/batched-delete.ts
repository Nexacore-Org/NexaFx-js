export interface BatchDeleteOptions {
  batchSize?: number;
  timeBudgetMs?: number;
  now?: () => number;
}

/**
 * Calls `deleteBatch` until it removes less than a full batch or the time
 * budget runs out; whatever is left goes on the next run.
 */
export async function deleteInBatches(
  deleteBatch: (limit: number) => Promise<number>,
  {
    batchSize = 1000,
    timeBudgetMs = 60_000,
    now = Date.now,
  }: BatchDeleteOptions = {},
): Promise<number> {
  const deadline = now() + timeBudgetMs;
  let total = 0;
  for (;;) {
    const deleted = await deleteBatch(batchSize);
    total += deleted;
    if (deleted < batchSize || now() >= deadline) return total;
  }
}
