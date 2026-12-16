import { AccountClosurePurgeJob } from './account-closure.purge.job';

/** Issue #1538 */
describe('AccountClosurePurgeJob (issue #1538)', () => {
  function build(due: Array<{ id: string }>) {
    const manager = {
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const repo = {
      find: jest.fn().mockResolvedValueOnce(due).mockResolvedValue([]),
      manager: { transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)) },
    };
    return { job: new AccountClosurePurgeJob(repo as never), repo, manager };
  }

  it('selects only ids of due, unpurged rows, including soft-deleted ones, in pages', async () => {
    const { job, repo } = build([]);

    await job.purgeExpiredPersonalData();

    const arg = repo.find.mock.calls[0][0];
    expect(arg.withDeleted).toBe(true);
    expect(arg.select).toEqual(['id']);
    expect(arg.take).toBe(200);
    expect(arg.where.piiPurgeAt._type).toBe('lessThanOrEqual');
    expect(arg.where.piiPurgedAt._type).toBe('isNull');
  });

  it('anonymises each due row and deletes dependent personal data', async () => {
    const { job, manager } = build([{ id: 'u1' }, { id: 'u2' }]);

    await expect(job.purgeExpiredPersonalData()).resolves.toEqual({ purged: 2, failed: 0 });

    const patch = manager.update.mock.calls[0][2];
    expect(patch).toMatchObject({ email: 'deleted-u1@archived.local', firstName: '[deleted]', isActive: false });
    expect(patch.passwordHash).toMatch(/^purged:[0-9a-f]{48}$/);
    expect(manager.delete).toHaveBeenCalledTimes(6);
  });

  it('keeps going when one account fails', async () => {
    const { job, manager } = build([{ id: 'u1' }, { id: 'u2' }]);
    manager.update.mockRejectedValueOnce(new Error('unique violation'));

    await expect(job.purgeExpiredPersonalData()).resolves.toEqual({ purged: 1, failed: 1 });
  });

  it('does nothing when nothing is due', async () => {
    const { job, manager } = build([]);
    await expect(job.purgeExpiredPersonalData()).resolves.toEqual({ purged: 0, failed: 0 });
    expect(manager.update).not.toHaveBeenCalled();
  });
});
