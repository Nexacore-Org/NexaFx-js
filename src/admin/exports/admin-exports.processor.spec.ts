import { existsSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AdminExportsProcessor } from './admin-exports.processor';

const tx = (i: number) => ({
  id: `tx-${i}`,
  amount: 1,
  currency: 'USD',
  createdAt: new Date('2026-01-01T00:00:00Z'),
});

function make(getMany: jest.Mock) {
  const qb: any = {};
  for (const step of ['where', 'andWhere', 'orderBy', 'addOrderBy', 'take']) {
    qb[step] = jest.fn().mockReturnValue(qb);
  }
  qb.getMany = getMany;
  const store = jest.fn().mockReturnValue({
    downloadUrl: 'url',
    expiresAt: new Date(),
  });
  const processor = new AdminExportsProcessor(
    { createQueryBuilder: () => qb } as any,
    { store } as any,
    { notifyExportReady: jest.fn() } as any,
  );
  return { processor, store, qb };
}

const job = (id: string, from = '2026-01-01') =>
  ({
    id,
    data: { from, to: '2026-02-01', requestedByEmail: 'a@b.co' },
    progress: jest.fn(),
  }) as any;
const path = (id: string) => join(tmpdir(), `export-${id}.csv`);

describe('AdminExportsProcessor', () => {
  it('pages by keyset and writes every row', async () => {
    const getMany = jest
      .fn()
      .mockResolvedValueOnce(Array.from({ length: 1000 }, (_, i) => tx(i)))
      .mockResolvedValueOnce([tx(1000)]);
    const { processor, qb } = make(getMany);

    await processor.handle(job('paging'));

    expect(getMany).toHaveBeenCalledTimes(2);
    expect(qb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('t.id > :cId'),
      expect.objectContaining({ cId: 'tx-999' }),
    );
    const lines = readFileSync(path('paging'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1002);
    rmSync(path('paging'), { force: true });
  });

  it('removes the temp file when a batch fails', async () => {
    const { processor, store } = make(
      jest.fn().mockRejectedValue(new Error('db gone')),
    );
    await expect(processor.handle(job('fail'))).rejects.toThrow('db gone');
    expect(existsSync(path('fail'))).toBe(false);
    expect(store).not.toHaveBeenCalled();
  });

  it('rejects an invalid date before creating a file', async () => {
    const { processor } = make(jest.fn());
    await expect(processor.handle(job('bad', 'nope'))).rejects.toThrow(
      'invalid date range',
    );
    expect(existsSync(path('bad'))).toBe(false);
  });
});
