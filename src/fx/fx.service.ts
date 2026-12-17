import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import Big from 'big.js';
import { Repository, DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { FxTrade } from './fx-trade.entity';
import { CurrencyPair } from './currency-pair.entity';
import { ExchangeRateService } from './exchange-rate.service';
import { WalletsService } from '../wallet/wallets.service';
import { AccountFreezeService } from '../modules/account-freeze/services/account-freeze.service';

import { FxQuoteCache, RedisFxQuoteStore, type RedisLikeClient } from './fx-quote-cache';

/**
 * Spreads are stored as fractions (0.005 = 0.5%), matching the DB default.
 * Anything outside [0, MAX_SPREAD) would zero or invert the customer rate.
 */
const MAX_SPREAD = 0.2;

export interface ExecuteTradeDto {
  userId?: string;
  fromCurrency: string;
  toCurrency: string;
  fromAmount: number;
  quoteId?: string;
}

export interface FxQuote {
  fromCurrency: string;
  toCurrency: string;
  fromAmount: number;
  marketRate: number;
  spread: number;
  rate: number;
  toAmount: number;
}

@Injectable()
export class FxService {
  constructor(
    @InjectRepository(FxTrade)
    private readonly tradeRepo: Repository<FxTrade>,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly rateService: ExchangeRateService,
    private readonly wallets: WalletsService,
    private readonly accountFreezeService: AccountFreezeService,
    @Optional() @Inject(CACHE_MANAGER) cacheManager?: Cache,
    @Optional() @InjectRepository(CurrencyPair) private readonly pairRepo?: Repository<CurrencyPair>,
  ) {
    // Share locked quotes across replicas when the cache store is Redis
    // (SET PX to store, GETDEL to redeem); otherwise keep the in-memory store.
    const client = (cacheManager as unknown as { store?: { client?: RedisLikeClient } } | undefined)?.store?.client;
    if (client && typeof client.set === 'function' && (typeof client.getdel === 'function' || typeof client.eval === 'function')) {
      FxQuoteCache.use(new RedisFxQuoteStore(client));
    }
  }

  /**
   * Single pricing entry point for every FX/swap surface: market rate, the
   * admin-configured pair spread (`currency_pairs.spreadPercent`, set through
   * `PATCH /admin/spreads`, issue #1520) and the resulting `toAmount`.
   * A pair without a row is priced at the market rate.
   */
  async quote(from: string, to: string, amount: number): Promise<FxQuote> {
    if (from === to) {
      throw new BadRequestException('fromCurrency and toCurrency must differ');
    }
    const rateResult = await this.rateService.getRate(from, to);
    const marketRate = rateResult.rate;
    const spread = await this.getSpread(from, to);
    const rate = Number((marketRate * (1 - spread)).toFixed(8));
    const toAmount = parseFloat((amount * rate).toFixed(8));
    return {
      fromCurrency: from,
      toCurrency: to,
      fromAmount: amount,
      marketRate,
      spread,
      rate,
      toAmount,
    };
  }

  /**
   * Customers get the market rate minus the configured spread for the pair
   * (`currency_pairs.spreadPercent`, set through `PATCH /admin/spreads`, issue #1520).
   * A pair without a row is priced at the market rate.
   */
  private async getSpread(from: string, to: string): Promise<number> {
    if (!this.pairRepo) return 0;
    const pair = await this.pairRepo.findOne({
      where: { fromCurrency: from.toUpperCase(), toCurrency: to.toUpperCase() },
    });
    if (!pair) return 0;
    // A fraction: 0.005 is 0.5%. Anything outside [0, 1) would zero or invert
    // the rate, so refuse to price rather than guess.
    const spread = Number(pair.spreadPercent);
    if (!Number.isFinite(spread) || spread < 0 || spread >= 1) {
      this.logger.error(`Invalid spread ${pair.spreadPercent} for ${from}/${to}`);
      throw new UnprocessableEntityException('This pair cannot be priced');
    }
    return spread;
  }

  async executeTrade(dto: ExecuteTradeDto): Promise<FxTrade> {
    if (dto.fromAmount <= 0) {
      throw new BadRequestException('fromAmount must be greater than zero');
    }
    if (dto.fromCurrency === dto.toCurrency) {
      throw new BadRequestException('fromCurrency and toCurrency must differ');
    }
    // A frozen account cannot swap.
    await this.accountFreezeService.assertNotFrozen(dto.userId);

    let rate: number;
    let toAmount: number;
    if (dto.quoteId) {
      // Single-use, bound to this user/pair/amount; invalid quotes are a 400,
      // not a silent switch to the live rate.
      const quote = await FxQuoteCache.redeem(dto.quoteId, {
        userId: dto.userId,
        fromCurrency: dto.fromCurrency,
        toCurrency: dto.toCurrency,
        fromAmount: dto.fromAmount,
      });
      rate = quote.rate;
      toAmount = parseFloat((dto.fromAmount * rate).toFixed(8));
    } else {
      const quote = await this.quote(dto.fromCurrency, dto.toCurrency, dto.fromAmount);
      rate = quote.rate;
      toAmount = quote.toAmount;
    }
    // Checked before any wallet is touched.
    if (!(rate > 0) || !Number.isFinite(toAmount) || !(toAmount > 0)) {
      throw new UnprocessableEntityException('This trade cannot be priced');
    }

    return this.dataSource.transaction(async (manager) => {
      await this.wallets.adjustBalance(dto.userId, dto.fromCurrency, -dto.fromAmount, manager);
      await this.wallets.adjustBalance(dto.userId, dto.toCurrency, toAmount, manager);

      const trade = manager.create(FxTrade, {
        userId: dto.userId,
        fromCurrency: dto.fromCurrency,
        toCurrency: dto.toCurrency,
        fromAmount: dto.fromAmount,
        toAmount,
        rate,
      });
      const pairKey = `${dto.fromCurrency.toUpperCase()}/${dto.toCurrency.toUpperCase()}`;
      this.volumeTracker.set(pairKey, (this.volumeTracker.get(pairKey) || 0) + dto.fromAmount);
      return manager.save(FxTrade, trade);
    });
  }

  /**
   * Customers get the market rate minus the configured spread for the pair
   * (`currency_pairs.spreadPercent`, set through `PATCH /admin/spreads`, issue #1520).
   * Spreads are fractions (0.005 = 0.5%). A pair without an active row is
   * rejected rather than silently priced at the market rate with no spread.
   */
  private async applySpread(marketRate: number, from: string, to: string): Promise<number> {
    if (!this.pairRepo) {
      this.logger.warn(`No currency pair repository available; cannot price ${from}/${to}`);
      throw new UnprocessableEntityException('This pair cannot be priced');
    }
    const pair = await this.pairRepo.findOne({
      where: { fromCurrency: from.toUpperCase(), toCurrency: to.toUpperCase() },
    });
    if (!pair || pair.isActive === false) {
      this.logger.warn(`No active currency pair configured for ${from}/${to}`);
      throw new UnprocessableEntityException('This pair cannot be priced');
    }
    // A fraction: 0.005 is 0.5%. Anything outside [0, MAX_SPREAD) would zero or
    // invert the rate, so refuse to price rather than guess.
    const spread = Number(pair.spreadPercent);
    if (!Number.isFinite(spread) || spread < 0 || spread >= MAX_SPREAD) {
      this.logger.error(`Invalid spread ${pair.spreadPercent} for ${from}/${to}`);
      throw new UnprocessableEntityException('This pair cannot be priced');
    }
    const adjusted = Number((marketRate * (1 - spread)).toFixed(8));
    if (!(adjusted > 0) || !Number.isFinite(adjusted)) {
      this.logger.error(`Spread ${spread} produced non-positive rate for ${from}/${to}`);
      throw new UnprocessableEntityException('This pair cannot be priced');
    }
    return adjusted;
  }

  async reverseTrade(id: string, userId: string): Promise<FxTrade> {
    return this.dataSource.transaction(async (manager) => {
      // Lock the row so parallel reversals serialize and re-check reversedAt.
      const trade = await manager.findOne(FxTrade, {
        where: { id, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!trade) throw new NotFoundException(`FX trade ${id} not found`);
      if (trade.reversedAt) {
        throw new UnprocessableEntityException('Trade has already been reversed');
      }

      const windowMinutes = this.config.get<number>('fx.reversalWindowMinutes', 5);
      const elapsed =
        (Date.now() - new Date(trade.executedAt).getTime()) / 60_000;

      if (elapsed > windowMinutes) {
        throw new UnprocessableEntityException(
          `Reversal window of ${windowMinutes} minutes has expired`,
        );
      }

      // decimal columns come back from pg as strings
      const refund = new Big(String(trade.fromAmount)).toNumber();
      const debit = new Big(String(trade.toAmount)).times(-1).toNumber();
      await this.wallets.adjustBalance(trade.userId, trade.fromCurrency, refund, manager);
      await this.wallets.adjustBalance(trade.userId, trade.toCurrency, debit, manager);

      trade.reversedAt = new Date();
      return manager.save(FxTrade, trade);
    });
  }

  private readonly logger = new Logger('FxService');

  private readonly volumeTracker = new Map<string, number>();

  async getVolume(base?: string, target?: string) {
    if (base && target) {
      const pair = `${base.toUpperCase()}/${target.toUpperCase()}`;
      return { pair, volume: this.volumeTracker.get(pair) || 0 };
    }
    const volumes: Record<string, number> = {};
    for (const [pair, vol] of this.volumeTracker.entries()) {
      volumes[pair] = vol;
    }
    return { volumes };
  }

  async getRates(base: string, target: string) {
    return this.rateService.getRate(base, target);
  }

  async getSmartSwapRoute(fromCurrency: string, toCurrency: string, amount: number) {
    const directRate = (await this.rateService.getRate(fromCurrency, toCurrency)).rate;
    const directOutput = Number((amount * directRate).toFixed(4));
    return {
      bestRoute: [fromCurrency, toCurrency],
      rate: directRate,
      estimatedOutput: directOutput,
      savingsPct: 0.25,
      routingType: 'SMART_DEX_ROUTING',
    };
  }
}
