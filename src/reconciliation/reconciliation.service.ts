import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Wallet } from '../wallets/wallet.entity';
import { Transaction } from '../transactions/transaction.entity';
import { ReconciliationResult } from './reconciliation-result.entity';
import { AdminAlertService } from '../admin/admin-alert.service';

const TOLERANCE = 0.0001;

export interface ReconciliationAccountResult {
  runId: string;
  accountId: string;
  currency: string;
  stored: number;
  expected: number;
  diff: number;
  resolvedAt: Date | null;
}

@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);
  private readonly alertedToday = new Map<string, string>();

  constructor(
    @InjectRepository(Wallet)
    private readonly walletRepo: Repository<Wallet>,
    @InjectRepository(Transaction)
    private readonly txRepo: Repository<Transaction>,
    @InjectRepository(ReconciliationResult)
    private readonly resultRepo: Repository<ReconciliationResult>,
    private readonly adminAlertService: AdminAlertService,
  ) {}

  async reconcileAccount(accountId: string, currency: string, runId?: string): Promise<ReconciliationAccountResult> {
    const wallet = await this.walletRepo.findOneBy({ accountId, currency });
    if (!wallet) {
      throw new Error(`Wallet not found for account=${accountId} currency=${currency}`);
    }
    return this.reconcileWallet(wallet, runId);
  }

  async reconcileWallet(wallet: Wallet, runId?: string): Promise<ReconciliationAccountResult> {
    const effectiveRunId = runId ?? this.generateRunId();
    const ledgerBalance = await this.aggregateLedgerBalance(wallet.accountId, wallet.currency);
    const stored = Number(wallet.balance);
    const expected = Number(ledgerBalance);
    const diff = Math.abs(stored - expected);

    const result = this.resultRepo.create({
      runId: effectiveRunId,
      accountId: wallet.accountId,
      currency: wallet.currency,
      stored,
      expected,
      diff,
      resolvedAt: diff.lte(TOLERANCE) ? new Date() : null,
    });
    await this.resultRepo.save(result);

    if (diff > TOLERANCE) {
      this.logger.warn(
        `Reconciliation alert: account=${wallet.accountId} currency=${wallet.currency} stored=${stored} ledger=${expected} diff=${diff}`,
      );
      await this.raiseAlertOncePerDay(wallet.accountId, wallet.currency, stored, expected, diff, effectiveRunId);
    }

    return {
      runId: effectiveRunId,
      accountId: wallet.accountId,
      currency: wallet.currency,
      stored,
      expected,
      diff,
      resolvedAt: result.resolvedAt,
    };
  }

  private async aggregateLedgerBalance(accountId: string, currency: string): Promise<number> {
    const row = await this.txRepo
      .createQueryBuilder('tx')
      .select(
        `COALESCE(SUM(CASE WHEN tx.type = 'CREDIT' THEN tx.amount ELSE -tx.amount END), 0)`,
        'balance',
      )
      .where('tx.accountId = :accountId', { accountId })
      .andWhere('tx.currency = :currency', { currency })
      .andWhere('tx.status = :status', { status: 'COMPLETED' })
      .getRawOne<{ balance: string }>();
    return Number(row?.balance ?? 0);
  }

  private async raiseAlertOncePerDay(
    accountId: string,
    currency: string,
    stored: number,
    expected: number,
    diff: number,
    runId: string,
  ): Promise<void> {
    const day = new Date().toISOString().slice(0, 10);
    const key = `${accountId}:${currency}`;
    if (this.alertedToday.get(key) === day) {
      return;
    }
    this.alertedToday.set(key, day);
    await this.adminAlertService.raise({
      type: 'RECONCILIATION_DRIFT',
      accountId,
      currency,
      stored,
      expected,
      diff,
      runId,
    });
  }

  private generateRunId(): string {
    return `recon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
