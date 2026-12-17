import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import Big from 'big.js';
import { StrKey } from 'stellar-sdk';
import { randomUUID } from 'crypto';
import { withTransaction } from '../common/helpers/with-transaction.helper';
import {
  normalizeCurrencyCode,
  isSupportedCurrency,
} from '../currencies/supported-currencies';
import { WalletBalanceEntity } from './wallet-balance.entity';
import { WalletBalance } from './wallets.types';
import { LedgerService } from '../ledger/ledger.service';
import { LedgerEntryType } from '../ledger/ledger-entry.entity';
import { Transaction, TransactionStatus } from '../transactions/transaction.entity';

@Injectable()
export class WalletsService {
  constructor(
    @InjectRepository(WalletBalanceEntity)
    private readonly walletRepository: Repository<WalletBalanceEntity>,
    private readonly dataSource: DataSource,
    private readonly ledgerService: LedgerService,
  ) {}

  async adjustBalance(
    accountId: string,
    currency: string,
    delta: number | string | Big,
    manager?: EntityManager,
    transactionId?: string,
  ): Promise<WalletBalance> {
    const normalizedCurrency = this.validateCurrency(currency);

    if (new Big(delta).eq(0)) {
      return this.getBalance(accountId, normalizedCurrency);
    }

    // #1060: run inside the caller's transaction when one is supplied,
    // instead of always opening an independent one that commits early.
    const run = async (manager: EntityManager) => {
      // #1572: make sure the row exists (insert-ignore) so the lock below is real
      // and concurrent first credits cannot hit the unique index.
      await manager
        .createQueryBuilder()
        .insert()
        .into(WalletBalanceEntity)
        .values({ accountId, currency: normalizedCurrency, balance: 0 } as any)
        .orIgnore()
        .execute();

      let wallet = await manager.findOne(WalletBalanceEntity, {
        where: { accountId, currency: normalizedCurrency },
        lock: { mode: 'pessimistic_write' as const },
      });

      if (!wallet) {
        wallet = manager.create(WalletBalanceEntity, {
          accountId,
          currency: normalizedCurrency,
          balance: 0,
        });
      }

      // #1059/#1431: preserve full precision; Big math end-to-end, stored as decimal string
      const newBalance = new Big(String(wallet.balance)).plus(delta);
      if (newBalance.lt(0)) {
        throw new BadRequestException('Insufficient balance');
      }

      wallet.balance = newBalance.toFixed(8);
      const saved = await manager.save(wallet);

      // #1427: write the ledger entry through the same EntityManager so it
      // commits/rolls back atomically with the wallet change, and link it to
      // the originating transaction when one is supplied.
      await this.ledgerService.recordEntry(
        {
          userId: accountId,
          transactionId,
          type: new Big(delta).gt(0) ? LedgerEntryType.CREDIT : LedgerEntryType.DEBIT,
          amount: new Big(delta).abs().toFixed(8) as any,
          currency: normalizedCurrency,
          balanceAfter: newBalance.toFixed(8) as any,
        },
        manager,
      );


      return {
        id: saved.id,
        accountId: saved.accountId,
        currency: saved.currency,
        balance: Number(saved.balance),
        label: saved.label,
        color: saved.color,
        isPrimary: saved.isPrimary,
        createdAt: saved.createdAt,
        updatedAt: saved.updatedAt,
      };
    };

    return manager ? run(manager) : withTransaction(this.dataSource, run);
  }

  async getBalance(
    accountId: string,
    currency: string,
  ): Promise<WalletBalance> {
    const normalizedCurrency = this.validateCurrency(currency);

    const wallet = await this.walletRepository.findOne({
      where: { accountId, currency: normalizedCurrency },
    });

    if (!wallet) {
      return {
        accountId,
        currency: normalizedCurrency,
        balance: 0,
      };
    }

    return {
      id: wallet.id,
      accountId: wallet.accountId,
      currency: wallet.currency,
      balance: Number(wallet.balance),
      label: wallet.label,
      color: wallet.color,
      isPrimary: wallet.isPrimary,
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    };
  }

  async getBalancesForAccount(accountId: string): Promise<WalletBalance[]> {
    const wallets = await this.walletRepository.find({
      where: { accountId },
    });

    return wallets.map((wallet) => ({
      id: wallet.id,
      accountId: wallet.accountId,
      currency: wallet.currency,
      balance: Number(wallet.balance),
      label: wallet.label,
      color: wallet.color,
      isPrimary: wallet.isPrimary,
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    }));
  }

  /**
   * #1728: atomically switch the primary wallet for an account. Unsets any
   * previous primary and sets the target currency as primary inside a single
   * transaction so the partial unique index (accountId) WHERE isPrimary is
   * never violated under concurrency.
   */
  async setPrimaryWallet(
    accountId: string,
    currency: string,
  ): Promise<WalletBalance> {
    const normalizedCurrency = this.validateCurrency(currency);

    return withTransaction(this.dataSource, async (manager) => {
      // Ensure the target wallet row exists before switching.
      await manager
        .createQueryBuilder()
        .insert()
        .into(WalletBalanceEntity)
        .values({ accountId, currency: normalizedCurrency, balance: 0 } as any)
        .orIgnore()
        .execute();

      // Lock all of this account's wallets so concurrent switches serialize.
      const wallets = await manager.find(WalletBalanceEntity, {
        where: { accountId },
        lock: { mode: 'pessimistic_write' as const },
      });

      const target = wallets.find((w) => w.currency === normalizedCurrency);
      if (!target) {
        throw new BadRequestException(`Wallet not found for currency: ${currency}`);
      }

      // Unset previous primary first so the partial unique index stays valid.
      for (const wallet of wallets) {
        if (wallet.isPrimary && wallet.id !== target.id) {
          wallet.isPrimary = false;
          await manager.save(wallet);
        }
      }

      if (!target.isPrimary) {
        target.isPrimary = true;
        await manager.save(target);
      }

      return {
        id: target.id,
        accountId: target.accountId,
        currency: target.currency,
        balance: Number(target.balance),
        label: target.label,
        color: target.color,
        isPrimary: target.isPrimary,
        createdAt: target.createdAt,
        updatedAt: target.updatedAt,
      };
    });
  }

  private validateCurrency(currency: string): string {
    const normalizedCurrency = normalizeCurrencyCode(currency);

    if (!isSupportedCurrency(normalizedCurrency)) {
      throw new BadRequestException(`Unsupported currency: ${currency}`);
    }

    return normalizedCurrency;
  }

  private readonly autoSweepConfigs = new Map<string, { threshold: number; coldStorageAddress: string }>();

  setAutoSweepConfig(userId: string, threshold: number, coldStorageAddress: string) {
    // #1426: only a real Ed25519 public key ("G...") is a valid cold-storage destination.
    if (!StrKey.isValidEd25519PublicKey(coldStorageAddress)) {
      throw new BadRequestException('coldStorageAddress is not a valid Stellar Ed25519 public key');
    }
    if (!Number.isFinite(threshold) || threshold < 0) {
      throw new BadRequestException('threshold must be a non-negative finite number');
    }
    const config = { threshold, coldStorageAddress };
    this.autoSweepConfigs.set(userId, config);
    return config;
  }

  getAutoSweepConfig(userId: string) {
    return this.autoSweepConfigs.get(userId) || null;
  }

  async processAutoSweep(userId: string, currency: string) {
    const config = this.getAutoSweepConfig(userId);
    if (!config) return { swept: false, reason: 'No auto-sweep config set' };
    const normalizedCurrency = this.validateCurrency(currency);
    currency = normalizedCurrency;
    // Debit + transaction record run in one DB transaction, taking the wallet
    // row lock first so a concurrent sweep sees the reduced balance.
    return withTransaction(this.dataSource, async (manager) => {
    const locked = await manager.findOne(WalletBalanceEntity, {
      where: { accountId: userId, currency: normalizedCurrency },
      lock: { mode: 'pessimistic_write' as const },
    });
    // #1426: Big math — Postgres decimal columns can come back as strings and
    // native float subtraction loses precision at 8dp.
    const balance = new Big(String(locked?.balance ?? 0));
    if (balance.gt(String(config.threshold))) {
      const sweepAmount = balance.minus(new Big(String(config.threshold))).toFixed(8);
      // Record the sweep as a real transaction so history/reconciliation can see it.
      // On-chain Stellar submission to coldStorageAddress is follow-up.
      const txRepo = manager.getRepository(Transaction);
      const tx = txRepo.create({
        senderId: userId,
        receiverId: userId,
        amount: Number(sweepAmount),
        currency,
        reference: `sweep_${randomUUID()}`,
        status: TransactionStatus.COMPLETED,
        completedAt: new Date(),
        metadata: {
          type: 'auto_sweep',
          description: 'Auto-sweep to cold storage',
          coldStorageAddress: config.coldStorageAddress,
        },
      });
      const savedTx = await txRepo.save(tx);
      await this.adjustBalance(userId, currency, -Number(sweepAmount), manager, savedTx.id);
      return {
        swept: true,
        sweepAmount,
        coldStorageAddress: config.coldStorageAddress,
        remainingBalance: config.threshold,
        transactionId: savedTx.id,
      };
    }
    return { swept: false, reason: 'Balance below threshold' };
    });
  }
}
