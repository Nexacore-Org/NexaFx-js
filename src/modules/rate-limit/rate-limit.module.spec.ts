import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { RateLimitRecordEntity } from './entities/rate-limit-record.entity';
import { PerUserRateLimitService } from './services/per-user-rate-limit.service';
import { PerUserRateLimitGuard } from './guards/per-user-rate-limit.guard';
import { RateLimitUsageController } from './controllers/rate-limit-usage.controller';

describe('RateLimitModule providers', () => {
  it('resolve with an in-memory repository', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RateLimitUsageController],
      providers: [
        PerUserRateLimitService,
        PerUserRateLimitGuard,
        { provide: getRepositoryToken(RateLimitRecordEntity), useValue: {} },
      ],
    }).compile();

    expect(moduleRef.get(PerUserRateLimitGuard)).toBeDefined();
    expect(moduleRef.get(RateLimitUsageController)).toBeDefined();
  });
});
