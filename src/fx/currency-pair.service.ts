import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CurrencyPair } from './currency-pair.entity';
import { UpsertCurrencyPairDto } from './dto/upsert-currency-pair.dto';

/**
 * Single source of truth for spread units: FRACTION (0.005 = 0.5%).
 * Must stay in sync with the DB check constraint and pricing layer.
 */
export const MIN_SPREAD_FRACTION = 0;
export const MAX_SPREAD_FRACTION = 0.2;

@Injectable()
export class CurrencyPairService {
  private readonly logger = new Logger(CurrencyPairService.name);

  constructor(
    @InjectRepository(CurrencyPair)
    private readonly currencyPairRepository: Repository<CurrencyPair>,
  ) {}

  async findAll(): Promise<CurrencyPair[]> {
    return this.currencyPairRepository.find({
      order: { fromCurrency: 'ASC', toCurrency: 'ASC' },
    });
  }

  async findOne(fromCurrency: string, toCurrency: string): Promise<CurrencyPair | null> {
    return this.currencyPairRepository.findOne({
      where: { fromCurrency, toCurrency },
    });
  }

  async findByPair(fromCurrency: string, toCurrency: string): Promise<CurrencyPair> {
    const pair = await this.findOne(fromCurrency, toCurrency);
    if (!pair) {
      throw new NotFoundException(
        `Currency pair ${fromCurrency}/${toCurrency} not found`,
      );
    }
    return pair;
  }

  async validatePair(fromCurrency: string, toCurrency: string): Promise<CurrencyPair> {
    if (fromCurrency === toCurrency) {
      throw new BadRequestException(
        `Cannot swap ${fromCurrency} to itself`,
      );
    }

    const pair = await this.findOne(fromCurrency, toCurrency);
    if (!pair) {
      throw new BadRequestException(
        `Currency pair ${fromCurrency}/${toCurrency} is not supported`,
      );
    }

    if (!pair.isActive) {
      throw new BadRequestException(
        `Currency pair ${fromCurrency}/${toCurrency} is currently disabled`,
      );
    }

    return pair;
  }

  async create(data: Partial<CurrencyPair>): Promise<CurrencyPair> {
    const pair = this.currencyPairRepository.create(data);
    return this.currencyPairRepository.save(pair);
  }

  async update(
    fromCurrency: string,
    toCurrency: string,
    data: Partial<CurrencyPair>,
  ): Promise<CurrencyPair> {
    const pair = await this.findByPair(fromCurrency, toCurrency);
    Object.assign(pair, data);
    return this.currencyPairRepository.save(pair);
  }

  async remove(fromCurrency: string, toCurrency: string): Promise<void> {
    const pair = await this.findByPair(fromCurrency, toCurrency);
    await this.currencyPairRepository.remove(pair);
  /**
   * Validate a spread value expressed as a fraction (0 <= spread < 0.2).
   * Rejects percent-style inputs such as 2.5 that would otherwise produce
   * negative customer rates.
   */
  validateSpread(spread: number): void {
    if (typeof spread !== 'number' || Number.isNaN(spread)) {
      throw new BadRequestException('Spread must be a number');
    }
    if (spread < MIN_SPREAD_FRACTION || spread >= MAX_SPREAD_FRACTION) {
      throw new BadRequestException(
        `Spread must be a fraction in [${MIN_SPREAD_FRACTION}, ${MAX_SPREAD_FRACTION}) (e.g. 0.005 = 0.5%)`,
      );
    }
  }

  validatePair(baseCurrency: string, quoteCurrency: string): void {
    if (!baseCurrency || !quoteCurrency) {
      throw new BadRequestException('baseCurrency and quoteCurrency are required');
    }
    if (baseCurrency === quoteCurrency) {
      throw new BadRequestException('baseCurrency and quoteCurrency must differ');
    }
  }

  async upsert(dto: UpsertCurrencyPairDto): Promise<CurrencyPair> {
    this.validatePair(dto.baseCurrency, dto.quoteCurrency);
    this.validateSpread(dto.spreadPercent);

    const existing = await this.currencyPairRepository.findOne({
      where: { baseCurrency: dto.baseCurrency, quoteCurrency: dto.quoteCurrency },
    });

    if (existing) {
      existing.spreadPercent = dto.spreadPercent;
      if (dto.isActive !== undefined) {
        existing.isActive = dto.isActive;
      }
      return this.currencyPairRepository.save(existing);
    }

    const pair = this.currencyPairRepository.create({
      baseCurrency: dto.baseCurrency,
      quoteCurrency: dto.quoteCurrency,
      spreadPercent: dto.spreadPercent,
      isActive: dto.isActive ?? true,
    });
    return this.currencyPairRepository.save(pair);
  }

  async findAll(): Promise<CurrencyPair[]> {
    return this.currencyPairRepository.find({ order: { baseCurrency: 'ASC', quoteCurrency: 'ASC' } });
  }

  async findActive(baseCurrency: string, quoteCurrency: string): Promise<CurrencyPair | null> {
    return this.currencyPairRepository.findOne({
      where: { baseCurrency, quoteCurrency, isActive: true },
    });
  }

  async setActive(baseCurrency: string, quoteCurrency: string, isActive: boolean): Promise<CurrencyPair> {
    const pair = await this.currencyPairRepository.findOne({
      where: { baseCurrency, quoteCurrency },
    });
    if (!pair) {
      throw new NotFoundException(`Currency pair ${baseCurrency}/${quoteCurrency} not found`);
    }
    pair.isActive = isActive;
    return this.currencyPairRepository.save(pair);
  }
}
