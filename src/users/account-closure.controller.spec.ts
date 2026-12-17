import { AccountClosureController } from './account-closure.controller';

describe('AccountClosureController data export', () => {
  const dataExport = {
    request: jest.fn().mockResolvedValue({ exportId: 'e1' }),
    resolve: jest.fn().mockReturnValue('/tmp/e1.json'),
  };
  const controller = new AccountClosureController({} as any, dataExport as any);

  it('requests an export for the authenticated user', async () => {
    await controller.requestExport('user-1');
    expect(dataExport.request).toHaveBeenCalledWith('user-1');
  });

  it('resolves the download with the user id, export id and token', () => {
    const res = { download: jest.fn() };
    controller.download('user-1', 'e1', 'tok', res as any);
    expect(dataExport.resolve).toHaveBeenCalledWith('user-1', 'e1', 'tok');
    expect(res.download).toHaveBeenCalledWith('/tmp/e1.json', 'nexafx-data-export-e1.json');
  });

  it('throttles export requests', () => {
    const keys = Reflect.getMetadataKeys(AccountClosureController.prototype.requestExport);
    expect(keys.some((key) => String(key).startsWith('THROTTLER:'))).toBe(true);
  });
});
