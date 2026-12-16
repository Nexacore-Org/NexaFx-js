import { ExchangeRatesService } from './exchange-rates.service';
import { SUPPORTED_EXCHANGE_RATE_PAIRS } from './exchange-rate.constants';

function build() {
  const cacheRepo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((entity: object) => entity),
    save: jest.fn((entity: object) => Promise.resolve(entity)),
    count: jest.fn().mockResolvedValue(1),
  };
  const historyRepo = {
    create: jest.fn((entity: object) => entity),
    save: jest.fn((entity: object) => Promise.resolve(entity)),
  };
  const gateway = { broadcastRateUpdate: jest.fn(), seedCurrentRates: jest.fn() };
  const fxRateService = {
    getRate: jest.fn().mockResolvedValue({ rate: 1.25, provider: 'test' }),
  };
  const rateAlerts = { checkThresholds: jest.fn().mockResolvedValue(undefined) };
  const service = new ExchangeRatesService(
    cacheRepo as never,
    historyRepo as never,
    gateway as never,
    fxRateService as never,
    rateAlerts as never,
  );
  return { service, cacheRepo, gateway, fxRateService, rateAlerts };
}

describe('ExchangeRatesService rate broadcasting', () => {
  it('broadcasts every refreshed pair when rates have expired', async () => {
    const { service, gateway, rateAlerts } = build();

    await service.refreshExpiredRates();

    expect(gateway.broadcastRateUpdate.mock.calls).toEqual(
      SUPPORTED_EXCHANGE_RATE_PAIRS.map((pair) => [pair, 1.25]),
    );
    expect(rateAlerts.checkThresholds).toHaveBeenCalled();
  });

  it('does nothing when no cached rate has expired', async () => {
    const { service, cacheRepo, gateway, fxRateService } = build();
    cacheRepo.count.mockResolvedValue(0);

    await service.refreshExpiredRates();

    expect(fxRateService.getRate).not.toHaveBeenCalled();
    expect(gateway.broadcastRateUpdate).not.toHaveBeenCalled();
  });

  it('seeds the gateway snapshot on startup', async () => {
    const { service, cacheRepo, gateway } = build();
    cacheRepo.find.mockResolvedValue([{ pair: 'USD/NGN', rate: '1550.00000000' }]);

    await service.onModuleInit();

    expect(gateway.seedCurrentRates).toHaveBeenCalledWith([
      { currencyPair: 'USD/NGN', rate: 1550 },
    ]);
  });
});
