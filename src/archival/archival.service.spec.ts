import { ArchivalService } from './archival.service';

function build(enabled: boolean) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('pg_attribute')) return [{ name: 'id', type: 'uuid' }, { name: 'added', type: 'text' }];
    if (sql.includes('WITH moved')) return [{ moved: 0 }];
    return [];
  });
  const config = { get: jest.fn((key: string) => (key === 'archive.enabled' ? enabled : undefined)) };
  return { service: new ArchivalService({ query } as never, config as never), query };
}

describe('ArchivalService', () => {
  it('does nothing when disabled', async () => {
    const { service, query } = build(false);
    await service.archiveAll();
    expect(query).not.toHaveBeenCalled();
  });

  it('adds new source columns and inserts them by name', async () => {
    const { service, query } = build(true);
    await service.archiveAll();
    const sql = query.mock.calls.map(([text]) => text).join('\n');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "added" text');
    expect(sql).toContain('("id", "added", "archivedAt")');
  });
});
