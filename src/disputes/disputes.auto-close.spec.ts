import { DisputesService } from './disputes.service';

function make(update: jest.Mock, pages: Array<Array<{ id: string }>>) {
  const builder: any = {};
  for (const step of ['update', 'set', 'where', 'andWhere', 'returning']) {
    builder[step] = jest.fn().mockReturnValue(builder);
  }
  builder.execute = update;
  const find = jest.fn();
  pages.forEach((page) => find.mockResolvedValueOnce(page));
  find.mockResolvedValue([]);
  const events = { emit: jest.fn() };
  const service = new DisputesService(
    {} as any,
    {} as any,
    { find, createQueryBuilder: () => builder } as any,
    {} as any,
    events as any,
  );
  return { service, events, builder };
}

const full = (prefix: string) =>
  Array.from({ length: 200 }, (_, i) => ({ id: `${prefix}-${i}` }));

describe('autoCloseStaleDisputes', () => {
  it('announces only rows the guarded update actually changed', async () => {
    const update = jest
      .fn()
      .mockResolvedValue({ raw: [{ id: 'a', userId: 'u1' }] });
    const { service, events, builder } = make(update, [
      [{ id: 'a' }, { id: 'resolved-meanwhile' }],
    ]);

    await service.autoCloseStaleDisputes();

    expect(builder.andWhere).toHaveBeenCalledWith(
      'status IN (:...openStatuses)',
      expect.anything(),
    );
    expect(events.emit).toHaveBeenCalledTimes(1);
  });

  it('carries on after a failing batch', async () => {
    const update = jest
      .fn()
      .mockRejectedValueOnce(new Error('deadlock'))
      .mockResolvedValue({ raw: [{ id: 'b', userId: 'u2' }] });
    const { service, events } = make(update, [full('a'), [{ id: 'b' }]]);

    await service.autoCloseStaleDisputes();

    expect(update).toHaveBeenCalledTimes(2);
    expect(events.emit).toHaveBeenCalledTimes(1);
  });
});
