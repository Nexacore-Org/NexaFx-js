import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CurrencyPair } from './entities/currency-pair.entity';

@Injectable()
export class CurrencyPairService {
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
  }
}
