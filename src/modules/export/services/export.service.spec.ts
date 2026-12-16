import { ExportService } from './export.service';

describe('ExportService', () => {
  it('scopes history to the caller and drops joined user entities', async () => {
    const transactions = {
      findHistory: jest.fn().mockResolvedValue({
        items: [{ id: 't1', amount: 5, sender: { passwordHash: 'secret' } }],
        total: 1,
        page: 1,
        limit: 100,
      }),
    };
    const service = new ExportService(transactions as never, {} as never);

    let out = '';
    for await (const chunk of service.exportTransactions('u1', { format: 'json' })) out += chunk;

    expect(transactions.findHistory).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1' }));
    expect(JSON.parse(out).data[0].id).toBe('t1');
    expect(out).not.toContain('passwordHash');
  });
});
