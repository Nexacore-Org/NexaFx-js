import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { isSupportedCurrency } from '../currencies/supported-currencies';

export interface RateResult {
  base: string;
  target: string;
  rate: number;
  provider: string;
  fetchedAt: Date;
  ageMs: number;
  stale?: boolean;
}

interface CacheEntry {
  rate: number;
  provider: string;
  fetchedAt: Date;
}

@Injectable()
export class ExchangeRateService {
  private readonly logger = new Logger(ExchangeRateService.name);
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs: number;

  constructor(
    private readonly config: ConfigService,
    private readonly http: HttpService,
  ) {
    this.ttlMs =
      (this.config.get<number>('cache.exchangeRateTtlSeconds') ?? 60) * 1000;
  }

  async getRate(base: string, target: string): Promise<RateResult> {
    if (
      typeof base !== 'string' ||
      typeof target !== 'string' ||
      !isSupportedCurrency(base.toUpperCase()) ||
      !isSupportedCurrency(target.toUpperCase())
    ) {
      throw new BadRequestException('Unsupported currency code');
    }
    base = base.toUpperCase();
    target = target.toUpperCase();
    const key = `${base.toUpperCase()}:${target.toUpperCase()}`;
    const cached = this.cache.get(key);

    if (cached && Date.now() - cached.fetchedAt.getTime() < this.ttlMs) {
      return {
        base,
        target,
        rate: cached.rate,
        provider: cached.provider,
        fetchedAt: cached.fetchedAt,
        ageMs: Date.now() - cached.fetchedAt.getTime(),
      };
    }

    const result = await this.fetchWithFallback(base, target);
    const isStale = this.cache.get(key) === result;
    if (!isStale) this.cache.set(key, result);

    return {
      base,
      target,
      rate: result.rate,
      provider: result.provider,
      fetchedAt: result.fetchedAt,
      ageMs: Date.now() - result.fetchedAt.getTime(),
      stale: isStale,
    };
  }

  private async fetchWithFallback(
    base: string,
    target: string,
  ): Promise<CacheEntry> {
    try {
      return await this.fetchFromOpenExchangeRates(base, target);
    } catch (err) {
      this.logger.warn(
        `OpenExchangeRates failed, falling back: ${(err as Error).message}`,
      );
    }

    try {
      return await this.fetchFromExchangeRateHost(base, target);
    } catch (err) {
      this.logger.error(
        `ExchangeRateHost fallback also failed: ${(err as Error).message}`,
      );
    }

    const key = `${base.toUpperCase()}:${target.toUpperCase()}`;
    const cached = this.cache.get(key);
    if (cached) {
      const maxStaleMs =
        Number(process.env.FX_MAX_STALE_SECONDS ?? 3600) * 1000;
      if (Date.now() - cached.fetchedAt.getTime() > maxStaleMs) {
        throw new ServiceUnavailableException(
          'Exchange rate providers are unavailable and the cached rate is too old',
        );
      }
      this.logger.warn(
        `Both exchange rate providers failed; returning stale rate from cache for ${key}`,
      );
      return cached;
    }

    throw new ServiceUnavailableException(
      'Exchange rate providers are currently unavailable',
    );
  }

  private async fetchFromOpenExchangeRates(
    base: string,
    target: string,
  ): Promise<CacheEntry> {
    const apiKey = this.config.get<string>('fx.openExchangeRatesApiKey');
    const url = `https://openexchangerates.org/api/latest.json?${new URLSearchParams({
      app_id: String(apiKey),
      base,
      symbols: target,
    })}`;
    const res = await firstValueFrom(
      this.http.get<{ rates: Record<string, number> }>(url, { timeout: 4000, maxRedirects: 0 }),
    );
    const rate = res.data.rates[target.toUpperCase()];
    if (rate === undefined || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Rate not found for ${target}`);
    }
    return { rate, provider: 'openexchangerates', fetchedAt: new Date() };
  }

  private async fetchFromExchangeRateHost(
    base: string,
    target: string,
  ): Promise<CacheEntry> {
    const apiKey = this.config.get<string>('fx.exchangeRateHostApiKey');
    const url = `https://api.exchangerate.host/live?${new URLSearchParams({
      access_key: String(apiKey),
      source: base,
      currencies: target,
    })}`;
    const res = await firstValueFrom(
      this.http.get<{ quotes: Record<string, number> }>(url, { timeout: 4000, maxRedirects: 0 }),
    );
    const rateKey = `${base.toUpperCase()}${target.toUpperCase()}`;
    const rate = res.data.quotes?.[rateKey];
    if (rate === undefined || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Rate not found for ${target}`);
    }
    return { rate, provider: 'exchangeratehost', fetchedAt: new Date() };
  }
}
