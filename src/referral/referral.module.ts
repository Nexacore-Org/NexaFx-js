import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Referral } from './referral.entity';
import { ReferralCode } from './referral-code.entity';
import { ReferralReward } from './referral-reward.entity';
import { ReferralService } from './referral.service';
import { ReferralController } from './referral.controller';
import { WalletsModule } from '../wallet/wallets.module';
import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { FxModule } from '../fx/fx.module';
import { RefreshToken } from '../auth/refresh-token.entity';
import { Transaction } from '../transactions/transaction.entity';
import { ReferralQualificationListener } from './referral-qualification.listener';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Referral,
      ReferralCode,
      ReferralReward,
      RefreshToken,
      Transaction,
    ]),
    WalletsModule,
    UsersModule,
    AuditModule,
    FxModule,
  ],
  controllers: [ReferralController],
  providers: [ReferralService, ReferralQualificationListener],
  exports: [ReferralService],
})
export class ReferralModule {}
