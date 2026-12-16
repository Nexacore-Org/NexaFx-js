import { AppService } from './app.service';

describe('AppService shutdown', () => {
  afterEach(() => jest.useRealTimers());

  it('leaves no timer behind when the drain finishes', async () => {
    jest.useFakeTimers();
    const dataSource = { isInitialized: true, destroy: jest.fn() };
    await new AppService(dataSource as any).onApplicationShutdown('SIGTERM');
    expect(dataSource.destroy).toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not reject when closing the database fails', async () => {
    const dataSource = {
      isInitialized: true,
      destroy: jest.fn().mockRejectedValue(new Error('boom')),
    };
    await expect(
      new AppService(dataSource as any).onApplicationShutdown(),
    ).resolves.toBeUndefined();
  });
});
