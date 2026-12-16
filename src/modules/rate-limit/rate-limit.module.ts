import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RateLimitRuleEntity } from './entities/rate-limit-rule.entity';
import { RateLimitRecordEntity } from './entities/rate-limit-record.entity';
import { PerUserRateLimitService } from './services/per-user-rate-limit.service';
import { PerUserRateLimitGuard } from './guards/per-user-rate-limit.guard';
import { RateLimitUsageController } from './controllers/rate-limit-usage.controller';

@Module({
  imports: [TypeOrmModule.forFeature([RateLimitRuleEntity, RateLimitRecordEntity])],
  providers: [PerUserRateLimitService, PerUserRateLimitGuard],
  controllers: [RateLimitUsageController],
  exports: [PerUserRateLimitService, PerUserRateLimitGuard],
})
export class RateLimitModule {}
