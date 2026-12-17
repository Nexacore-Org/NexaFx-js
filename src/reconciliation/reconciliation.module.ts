import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Transaction } from '../transactions/transaction.entity';
import { WalletBalanceEntity } from '../wallet/wallet-balance.entity';
import { AuditModule } from '../audit/audit.module';
import { ReconciliationService } from './reconciliation.service';
import { LedgerVerificationService } from './ledger-verification.service';
import { LedgerVerificationResult } from './ledger-verification-result.entity';
import { ReconciliationResult } from './reconciliation-result.entity';
import { ReconciliationController } from './reconciliation.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Transaction,
      WalletBalanceEntity,
      LedgerVerificationResult,
      ReconciliationResult,
    ]),
    AuditModule,
  ],
  controllers: [ReconciliationController],
  providers: [ReconciliationService, LedgerVerificationService],
  exports: [ReconciliationService, LedgerVerificationService],
})
export class ReconciliationModule {}
