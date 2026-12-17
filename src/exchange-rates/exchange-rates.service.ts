import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan, LessThanOrEqual } from 'typeorm';
import { CronExpression } from '@nestjs/schedule';
import Big from 'big.js';
import { ClusterCron } from '../common/locks/cluster-cron.decorator';
import { ExchangeRateCacheEntity } from './entities/exchange-rate-cache.entity';
import { ExchangeRateHistoryEntity } from './entities/exchange-rate-history.entity';
import { Repository, LessThan } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { ExchangeRateCache } from './entities/exchange-rate-cache.entity';
import { ExchangeRateHistory } from './entities/exchange-rate-history.entity';
import { QueryExchangeRateHistoryDto } from './dto/query-exchange-rate-history.dto';

const SUPPORTED_PAIRS = ['USD/NGN', 'EUR/NGN', 'GBP/NGN', 'USD/EUR', 'USD/GBP'];
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_MAX_STALE_MS = 24 * 60 * 60 * 1000; // 24 hours
const PROVIDER_TIMEOUT_MS = 4000;

export interface ExchangeRateResult {
  pair: string;
  rate: number;
  cachedAt: Date;
  stale?: boolean;
}

@Injectable()
export class ExchangeRatesService {
  private readonly logger = new Logger(ExchangeRatesService.name);
  private readonly inFlight = new Map<string, Promise<ExchangeRateResult>>();

  constructor(
    @InjectRepository(ExchangeRateCache)
    private readonly cacheRepo: Repository<ExchangeRateCache>,
    @InjectRepository(ExchangeRateHistory)
    private readonly historyRepo: Repository<ExchangeRateHistory>,
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
  ) {}

  private get maxStaleMs(): number {
    const configured = this.configService.get<number>('EXCHANGE_RATE_MAX_STALE_MS');
    return configured ?? DEFAULT_MAX_STALE_MS;
  }

  private isExpired(row: ExchangeRateCache): boolean {
    return Date.now() - new Date(row.updatedAt).getTime() > CACHE_TTL_MS;
  }

  private isBeyondMaxStale(row: ExchangeRateCache): boolean {
    return Date.now() - new Date(row.updatedAt).getTime() > this.maxStaleMs;
  }

  private async fetchFromProvider(pair: string): Promise<number> {
    const [base, quote] = pair.split('/');
    const url = this.configService.get<string>('EXCHANGE_RATE_PROVIDER_URL');
    if (!url) {
      throw new Error('Exchange rate provider URL not configured');
    }
    const response = await firstValueFrom(
      this.httpService.get(`${url}?from=${base}&to=${quote}`, {
        timeout: PROVIDER_TIMEOUT_MS,
      }),
    );
    const rate = response?.data?.rate ?? response?.data?.result;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Invalid rate returned for ${pair}`);
    }
    return rate;
  }

  private async refreshPair(pair: string): Promise<ExchangeRateResult> {
    const existing = this.inFlight.get(pair);
    if (existing) {
      return existing;
    }

    const promise = (async (): Promise<ExchangeRateResult> => {
      try {
        const rate = await this.fetchFromProvider(pair);
        const now = new Date();
        let row = await this.cacheRepo.findOne({ where: { pair } });
        if (row) {
          row.rate = rate;
          row.updatedAt = now;
        } else {
          row = this.cacheRepo.create({ pair, rate, updatedAt: now });
        }
        await this.cacheRepo.save(row);
        await this.historyRepo.save(
          this.historyRepo.create({ pair, rate, recordedAt: now }),
        );
        return { pair, rate, cachedAt: now, stale: false };
      } catch (error) {
        this.logger.warn(
          `Failed to refresh exchange rate for ${pair}: ${(error as Error).message}`,
        );
        const previous = await this.cacheRepo.findOne({ where: { pair } });
        if (previous) {
          return {
            pair,
            rate: previous.rate,
            cachedAt: previous.updatedAt,
            stale: true,
          };
        }
        throw error;
      } finally {
        this.inFlight.delete(pair);
      }
    })();

    this.inFlight.set(pair, promise);
    return promise;
  }

  async getRates(): Promise<ExchangeRateResult[]> {
    const cached = await this.cacheRepo.find();
    const byPair = new Map(cached.map((row) => [row.pair, row]));

    const needsRefresh = SUPPORTED_PAIRS.some((pair) => {
      const row = byPair.get(pair);
      return !row || this.isExpired(row);
    });

    if (needsRefresh) {
      const pairsToRefresh = SUPPORTED_PAIRS.filter((pair) => {
        const row = byPair.get(pair);
        return !row || this.isExpired(row);
      });
      await Promise.allSettled(pairsToRefresh.map((pair) => this.refreshPair(pair)));
    }

    const refreshed = await this.cacheRepo.find();
    const refreshedByPair = new Map(refreshed.map((row) => [row.pair, row]));

    return SUPPORTED_PAIRS.map((pair) => {
      const row = refreshedByPair.get(pair);
      if (!row) {
        return { pair, rate: 0, cachedAt: new Date(0), stale: true };
      }
      return {
        pair,
        rate: row.rate,
        cachedAt: row.updatedAt,
        stale: this.isExpired(row),
      };
    });
  }

  async getRateByPair(pair: string): Promise<ExchangeRateResult> {
    const normalized = pair.toUpperCase();
    if (!SUPPORTED_PAIRS.includes(normalized)) {
      throw new NotFoundException(`Unsupported currency pair: ${normalized}`);
    }

    const row = await this.cacheRepo.findOne({ where: { pair: normalized } });
    if (row && !this.isExpired(row)) {
      return { pair: normalized, rate: row.rate, cachedAt: row.updatedAt, stale: false };
    }

    return this.refreshPair(normalized);
  }

  async calculateConversion(from: string, to: string, amount: number) {
    const fromCode = from.toUpperCase();
    const toCode = to.toUpperCase();

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be a positive number');
    }

    let rate: Big;
    try {
      const result = await this.fxRateService.getRate(fromCode, toCode);
      rate = new Big(result.rate.toString());
    } catch (error) {
      throw new BadRequestException(
        `No rate available for pair ${fromCode}/${toCode}`,
      );
    }

    if (!rate.gt(0)) {
      throw new BadRequestException('No rate available for pair');
    }

    const convertedAmount = new Big(amount.toString())
      .times(rate)
      .toFixed(8);

    return {
      from: fromCode,
      to: toCode,
      amount,
      convertedAmount: Number(convertedAmount),
      rate: Number(rate.toFixed(8)),
    };
  }

  async getHistory(query: QueryExchangeRateHistoryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Record<string, unknown> = {};
    if (query.pair) {
      where.pair = query.pair.toUpperCase();
    }
    if (query.from) {
      where.recordedAt = LessThan(new Date(query.from));
    }
    const [items, total] = await this.historyRepo.findAndCount({
      where,
      order: { recordedAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { items, total, page, limit };
  }
}
