import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WalletBalanceSnapshotEntity } from '../entities/wallet-balance-snapshot.entity';
import { WalletBalanceEntity } from '../../../wallet/wallet-balance.entity';
import { ExchangeRateService } from '../../../fx/exchange-rate.service';
import { QueryWalletHistoryDto } from '../dto/query-wallet-history.dto';

const SNAPSHOT_PAGE_SIZE = 100;

@Injectable()
export class WalletHistoryService {
  private readonly logger = new Logger(WalletHistoryService.name);

  constructor(
    @InjectRepository(WalletBalanceSnapshotEntity)
    private readonly snapshotRepo: Repository<WalletBalanceSnapshotEntity>,
    @InjectRepository(WalletBalanceEntity)
    private readonly walletBalanceRepo: Repository<WalletBalanceEntity>,
    private readonly exchangeRateService: ExchangeRateService,
  ) {}

  async recordSnapshot(userId: string): Promise<WalletBalanceSnapshotEntity> {
    const walletBalances = await this.walletBalanceRepo.find({
      where: { accountId: userId },
    });

    const balances: Record<string, number> = {};
    const totalsByCurrency = new Map<string, bigint>();

    for (const walletBalance of walletBalances) {
      const amount = Number(walletBalance.balance) || 0;
      const currency = walletBalance.currency;
      balances[currency] = (balances[currency] ?? 0) + amount;
      const scaled = BigInt(Math.round(amount * 1e8));
      totalsByCurrency.set(currency, (totalsByCurrency.get(currency) ?? 0n) + scaled);
    }

    const rates = new Map<string, number>();
    for (const currency of totalsByCurrency.keys()) {
      if (currency === 'USD') {
        rates.set(currency, 1);
        continue;
      }
      try {
        const { rate } = await this.exchangeRateService.getRate(currency, 'USD');
        rates.set(currency, rate);
      } catch (err) {
        this.logger.warn(
          `Missing exchange rate for ${currency}->USD while snapshotting user ${userId}: ${(err as Error).message}`,
        );
      }
    }

    let totalScaled = 0n;
    let partial = false;
    for (const [currency, scaledAmount] of totalsByCurrency.entries()) {
      const rate = rates.get(currency);
      if (rate === undefined) {
        partial = true;
        continue;
      }
      totalScaled += BigInt(Math.round(Number(scaledAmount) * rate));
    }
    const totalValueUsd = Number(totalScaled) / 1e8;

    const snapshotDate = new Date();
    snapshotDate.setUTCHours(0, 0, 0, 0);

    const snapshot = this.snapshotRepo.create({
      userId,
      balances,
      totalValueUsd,
      snapshotDate,
      ...(partial ? { partial: true } : {}),
    } as Partial<WalletBalanceSnapshotEntity>);

    return this.snapshotRepo.save(snapshot);
  }

  async snapshotActiveUsers(): Promise<number> {
    let page = 1;
    let processed = 0;

    while (true) {
      const userIds = await this.walletBalanceRepo
        .createQueryBuilder('wb')
        .select('DISTINCT wb.accountId', 'accountId')
        .orderBy('wb.accountId', 'ASC')
        .skip((page - 1) * SNAPSHOT_PAGE_SIZE)
        .take(SNAPSHOT_PAGE_SIZE)
        .getRawMany<{ accountId: string }>();

      if (userIds.length === 0) {
        break;
      }

      for (const { accountId } of userIds) {
        try {
          await this.recordSnapshot(accountId);
          processed += 1;
        } catch (err) {
          this.logger.error(
            `Failed to snapshot wallet history for user ${accountId}: ${(err as Error).message}`,
          );
        }
      }

      if (userIds.length < SNAPSHOT_PAGE_SIZE) {
        break;
      }
      page += 1;
    }

    return processed;
  }

  async getHistory(userId: string, dto: QueryWalletHistoryDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const qb = this.snapshotRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId })
      .orderBy('s.snapshotDate', 'DESC');

    if (dto.startDate && dto.endDate) {
      qb.andWhere('s.snapshotDate BETWEEN :startDate AND :endDate', {
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
      });
    } else if (dto.startDate) {
      qb.andWhere('s.snapshotDate >= :startDate', { startDate: new Date(dto.startDate) });
    } else if (dto.endDate) {
      qb.andWhere('s.snapshotDate <= :endDate', { endDate: new Date(dto.endDate) });
    }

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    if (dto.currency) {
      const filtered = data.map((snapshot) => ({
        ...snapshot,
        balances: { [dto.currency!]: snapshot.balances[dto.currency!] ?? 0 },
      }));
      return { data: filtered, total, page, limit };
    }

    return { data, total, page, limit };
  }
}
