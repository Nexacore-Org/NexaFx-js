import { Module } from '@nestjs/common';
import { ExportService } from './services/export.service';
import { ExportController } from './controllers/export.controller';
import { TransactionsModule } from '../../transactions/transactions.module';
import { WalletsModule } from '../../wallet/wallets.module';

@Module({
  imports: [TransactionsModule, WalletsModule],
  controllers: [ExportController],
  providers: [ExportService],
  exports: [ExportService],
})
export class ExportModule {}
