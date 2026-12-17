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

export interface LedgerBalanceRow {
  accountId: string;
  currency: string;
  balance: string;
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

  @ClusterCron('0 2 * * *', 'reconciliation:reconcile-all', { ttlMs: 60 * 60 * 1000 })
  async reconcileAll(): Promise<void> {
    // Keyset pagination: never load the whole wallet table into memory (issue #1550).
    let lastId: string | undefined;
    for (;;) {
      const page = await this.walletRepo.find({
        where: lastId ? { id: MoreThan(lastId) } : {},
        order: { id: 'ASC' },
        take: RECONCILE_PAGE_SIZE,
      });
      if (page.length === 0) break;

      // One aggregate query per page instead of one query per wallet (issue #1706).
      const ledgerBalances = await this.deriveLedgerBalances(page);

      for (const wallet of page) {
        const ledgerBalance = ledgerBalances.get(`${wallet.accountId}:${wallet.currency}`) ?? new Big('0');
        const diff = ledgerBalance.minus(new Big(String(wallet.balance))).abs();

        if (diff.gt(TOLERANCE)) {
          this.logger.warn(
            `Reconciliation alert: account=${wallet.accountId} currency=${wallet.currency} stored=${wallet.balance} ledger=${ledgerBalance} diff=${diff}`,
          );
        }
      }

      if (page.length < RECONCILE_PAGE_SIZE) break;
      lastId = page[page.length - 1].id;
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

    const ledgerBalances = await this.deriveLedgerBalances([wallet]);
    const ledgerBalance = ledgerBalances.get(`${accountId}:${currency}`) ?? new Big('0');
    const diff = ledgerBalance.minus(new Big(String(wallet.balance))).abs();

    if (diff.gt(TOLERANCE)) {
      this.logger.warn(
        `Reconciliation alert: account=${accountId} currency=${currency} stored=${wallet.balance} ledger=${ledgerBalance} diff=${diff}`,
      );
    }
  }

  /**
   * Derive expected balances for a set of wallets from completed transactions
   * (live + archived), grouped by account/currency in a single aggregate query.
   * Shared by both nightly jobs so they agree on the same data (issue #1706).
   */
  async deriveLedgerBalances(
    wallets: Array<Pick<WalletBalanceEntity, 'accountId' | 'currency'>>,
  ): Promise<Map<string, Big>> {
    const result = new Map<string, Big>();
    if (wallets.length === 0) return result;

    const accountIds = [...new Set(wallets.map((w) => w.accountId))];
    const currencies = [...new Set(wallets.map((w) => w.currency))];

    const accountPlaceholders = accountIds.map((_, i) => `$${i + 1}`).join(', ');
    const currencyPlaceholders = currencies
      .map((_, i) => `$${accountIds.length + i + 1}`)
      .join(', ');
    const statusParam = `$${accountIds.length + currencies.length + 1}`;
    const params = [...accountIds, ...currencies, TransactionStatus.COMPLETED];

    const query = (table: string) => `
      SELECT "receiverId" AS "accountId", currency,
             SUM(amount) AS "amountSum", SUM(COALESCE(fee, 0)) AS "feeSum",
             SUM(CASE WHEN metadata IS NOT NULL THEN 1 ELSE 0 END) AS "metaCount"
      FROM "${table}"
      WHERE ("receiverId" IN (${accountPlaceholders}) OR "senderId" IN (${accountPlaceholders}))
        AND currency IN (${currencyPlaceholders})
        AND status = ${statusParam}
      GROUP BY "receiverId", currency
    `;

    const liveRows = await this.dataSource.query(query('transactions'), params);
    const archivedRows = await this.dataSource
      .query(query('transactions_archive'), params)
      // Only a missing archive table is expected; anything else would skew the ledger sum.
      .catch((error: { code?: string }) => {
        if (error?.code === '42P01') return [];
        throw error;
      });

    // Fall back to per-row derivation when metadata is present, since sweep and
    // withdrawal rows are self-referencing and need row-level inspection.
    const hasMetadata = [...liveRows, ...archivedRows].some(
      (row: { metaCount?: string | number }) => Number(row.metaCount) > 0,
    );

    if (hasMetadata) {
      return this.deriveLedgerBalancesFromRows(wallets);
    }

    for (const row of [...liveRows, ...archivedRows]) {
      const key = `${row.accountId}:${row.currency}`;
      const current = result.get(key) ?? new Big('0');
      result.set(key, current.plus(new Big(String(row.amountSum ?? 0))));
    }

    return result;
  }

  private async deriveLedgerBalancesFromRows(
    wallets: Array<Pick<WalletBalanceEntity, 'accountId' | 'currency'>>,
  ): Promise<Map<string, Big>> {
    const result = new Map<string, Big>();
    for (const wallet of wallets) {
      const { accountId, currency } = wallet;
      const txs = await this.txRepo.find({
        where: [
          { receiverId: accountId, currency, status: TransactionStatus.COMPLETED },
          { senderId: accountId, currency, status: TransactionStatus.COMPLETED },
        ],
      });

      const archivedTxs = await this.dataSource
        .query(
          `SELECT "senderId", "receiverId", amount, fee, metadata FROM "transactions_archive"
           WHERE ("receiverId" = $1 OR "senderId" = $1) AND currency = $2 AND status = $3`,
          [accountId, currency, TransactionStatus.COMPLETED],
        )
        .catch((error: { code?: string }) => {
          if (error?.code === '42P01') return [];
          throw error;
        });

      let ledgerBalance = new Big('0');
      for (const tx of [...txs, ...archivedTxs]) {
        const amount = new Big(String(tx.amount));
        const fee = new Big(String(tx.fee ?? 0));
        const type = (tx.metadata as { type?: string } | null)?.type;

        if (type === 'auto_sweep' && tx.senderId === accountId) {
          // self-referencing sweep row: the wallet was debited by the swept amount
          ledgerBalance = ledgerBalance.minus(amount);
        } else if (tx.receiverId === accountId && type === 'withdrawal') {
          // self-referencing withdrawal row: money leaves the account
          ledgerBalance = ledgerBalance.minus(amount).minus(fee);
        } else if (tx.receiverId === accountId) {
          // confirmDeposit credits amount - fee; incoming transfers credit amount
          ledgerBalance = type === 'deposit'
            ? ledgerBalance.plus(amount).minus(fee)
            : ledgerBalance.plus(amount);
        } else if (tx.senderId === accountId) {
          // outgoing transfer: sender-side debit, previously never subtracted
          ledgerBalance = ledgerBalance.minus(amount).minus(fee);
        }
      }

      result.set(`${accountId}:${currency}`, ledgerBalance);
    }
    return result;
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
