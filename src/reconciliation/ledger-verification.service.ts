import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { ClusterCron } from '../common/locks/cluster-cron.decorator';
import Big from 'big.js';
import { Transaction, TransactionStatus } from '../transactions/transaction.entity';
import { WalletBalanceEntity } from '../wallet/wallet-balance.entity';
import { AuditService } from '../audit/audit.service';
import { LedgerVerificationResult } from './ledger-verification-result.entity';

const TOLERANCE = new Big('0.01');
const PAGE_SIZE = 1000;
const MAX_STORED_DISCREPANCIES = 100;

@Injectable()
export class LedgerVerificationService {
  private readonly logger = new Logger(LedgerVerificationService.name);

  constructor(
    @InjectRepository(Transaction)
    private readonly txRepo: Repository<Transaction>,
    @InjectRepository(WalletBalanceEntity)
    private readonly walletRepo: Repository<WalletBalanceEntity>,
    @InjectRepository(LedgerVerificationResult)
    private readonly resultRepo: Repository<LedgerVerificationResult>,
    private readonly auditService: AuditService,
  ) {}

  @ClusterCron('0 4 * * *', 'reconciliation:ledger-verification', { ttlMs: 60 * 60 * 1000 })
  async verify(): Promise<LedgerVerificationResult> {
    this.logger.log('Starting nightly ledger verification');
    const discrepancies: Record<string, unknown>[] = [];
    let totalChecked = 0;
    let lastId: string | null = null;

    // One wallet query and one grouped SUM per page, never one per wallet.
    for (;;) {
      const wallets: WalletBalanceEntity[] = await this.walletRepo.find({
        where: lastId ? { id: MoreThan(lastId) } : {},
        order: { id: 'ASC' },
        take: PAGE_SIZE,
      });
      if (wallets.length === 0) break;

      const totals = await this.ledgerTotals(wallets.map((w) => w.accountId));
      const found: Array<{ id: string; detail: Record<string, unknown> }> = [];
      for (const wallet of wallets) {
        const ledgerBalance = new Big(
          totals.get(`${wallet.accountId}|${wallet.currency}`) ?? '0',
        );
        const storedBalance = new Big(String(wallet.balance));
        const diff = ledgerBalance.minus(storedBalance).abs();
        if (!diff.gt(TOLERANCE)) continue;

        const detail = {
          accountId: wallet.accountId,
          currency: wallet.currency,
          stored: storedBalance.toFixed(8),
          ledger: ledgerBalance.toFixed(8),
          diff: diff.toFixed(8),
        };
        found.push({ id: wallet.id, detail });
        this.logger.warn(
          `Ledger discrepancy: account=${wallet.accountId} currency=${wallet.currency} stored=${storedBalance} ledger=${ledgerBalance} diff=${diff}`,
        );
      }

      await Promise.all(
        found.map(({ id, detail }) =>
          this.auditService.log({
            action: 'ledger.discrepancy',
            entityType: 'wallet_balance',
            entityId: id,
            after: detail,
          }),
        ),
      );
      discrepancies.push(...found.map((f) => f.detail));

      totalChecked += wallets.length;
      lastId = wallets[wallets.length - 1]!.id;
      if (wallets.length < PAGE_SIZE) break;
    }

    const storedDiscrepancies =
      discrepancies.length > 0
        ? discrepancies.slice(0, MAX_STORED_DISCREPANCIES)
        : null;
    const result = this.resultRepo.create({
      totalChecked,
      discrepancyCount: discrepancies.length,
      discrepancies: storedDiscrepancies,
    });
    const saved = await this.resultRepo.save(result);

    this.logger.log(
      `Ledger verification complete: checked=${totalChecked} discrepancies=${discrepancies.length}`,
    );
    return saved;
  }

  /**
   * Derive net balances per account/currency from COMPLETED transactions:
   * credits (receiver) minus debits (sender). Portable SQL (no ::numeric).
   */
  private async ledgerTotals(
    accountIds: string[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(accountIds)];
    const rows = await this.txRepo
      .createQueryBuilder('tx')
      .select('tx.receiverId', 'accountId')
      .addSelect('tx.currency', 'currency')
      .addSelect('SUM(tx.amount)', 'total')
      .where('tx.receiverId IN (:...ids) AND tx.status = :status', {
        ids,
        status: TransactionStatus.COMPLETED,
      })
      .groupBy('tx.receiverId')
      .addGroupBy('tx.currency')
      .getRawMany<{ accountId: string; currency: string; total: string }>();

    const debits = await this.txRepo
      .createQueryBuilder('tx')
      .select('tx.senderId', 'accountId')
      .addSelect('tx.currency', 'currency')
      .addSelect('SUM(tx.amount)', 'total')
      .where('tx.senderId IN (:...ids) AND tx.status = :status', {
        ids,
        status: TransactionStatus.COMPLETED,
      })
      .groupBy('tx.senderId')
      .addGroupBy('tx.currency')
      .getRawMany<{ accountId: string; currency: string; total: string }>();

    const totals = new Map<string, Big>();
    for (const r of rows) {
      const key = `${r.accountId}|${r.currency}`;
      totals.set(key, (totals.get(key) ?? new Big(0)).plus(new Big(String(r.total ?? '0'))));
    }
    for (const r of debits) {
      const key = `${r.accountId}|${r.currency}`;
      totals.set(key, (totals.get(key) ?? new Big(0)).minus(new Big(String(r.total ?? '0'))));
    }

    const result = new Map<string, string>();
    for (const [key, value] of totals) {
      result.set(key, value.toFixed(8));
    }
    return result;
  }
}
