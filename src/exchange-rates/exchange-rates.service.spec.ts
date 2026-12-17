import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ExchangeRatesService } from './exchange-rates.service';
import { FxRateService } from '../fx/fx-rate.service';

describe('ExchangeRatesService.calculateConversion', () => {
  let service: ExchangeRatesService;
  let fxRateService: { getRate: jest.Mock };

  beforeEach(async () => {
    fxRateService = { getRate: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExchangeRatesService,
        { provide: FxRateService, useValue: fxRateService },
      ],
    }).compile();

    service = module.get<ExchangeRatesService>(ExchangeRatesService);
  });

  it('prices NGN->USD via inverse rate', async () => {
    fxRateService.getRate.mockResolvedValue({ rate: '0.00065' });

    const result = await service.calculateConversion('NGN', 'USD', '1000');

    expect(fxRateService.getRate).toHaveBeenCalledWith('NGN', 'USD');
    expect(result).toBeDefined();
    expect(Number(result.convertedAmount)).toBeCloseTo(0.65, 5);
  });

  it('prices EUR->GBP cross pair via USD', async () => {
    fxRateService.getRate.mockResolvedValue({ rate: '0.85' });

    const result = await service.calculateConversion('EUR', 'GBP', '100');

    expect(fxRateService.getRate).toHaveBeenCalledWith('EUR', 'GBP');
    expect(result).toBeDefined();
    expect(Number(result.convertedAmount)).toBeCloseTo(85, 5);
  });

  it('rejects invalid amounts', async () => {
    await expect(
      service.calculateConversion('USD', 'NGN', 'abc'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects negative amounts', async () => {
    await expect(
      service.calculateConversion('USD', 'NGN', '-10'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unsupported currency codes with 400', async () => {
    await expect(
      service.calculateConversion('XXX', 'NGN', '10'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
