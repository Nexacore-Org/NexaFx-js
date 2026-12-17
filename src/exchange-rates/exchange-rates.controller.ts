import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { ExchangeRatesService } from './exchange-rates.service';
import { QueryExchangeRateHistoryDto } from './dto/query-exchange-rate-history.dto';
import { CalculateConversionDto } from './dto/calculate-conversion.dto';

@ApiTags('Exchange Rates')
@Controller('exchange-rates')
export class ExchangeRatesController {
  constructor(private readonly exchangeRatesService: ExchangeRatesService) {}

  @Get()
  @ApiOperation({ summary: 'Get current exchange rates' })
  @ApiOkResponse({ description: 'Current exchange rates for all supported pairs' })
  async getRates() {
    const rates = await this.exchangeRatesService.getRates();
    return {
      success: true,
      data: rates,
    };
  }

  @Get('public')
  @ApiOperation({ summary: 'Public exchange rates endpoint' })
  async getPublicRates() {
    const rates = await this.exchangeRatesService.getRates();
    return {
      success: true,
      data: rates,
    };
  }

  @Get('calculate')
  @ApiOperation({ summary: 'Lightweight currency conversion calculator' })
  async calculate(@Query() query: CalculateConversionDto) {
    const result = await this.exchangeRatesService.calculateConversion(
      query.from || 'USD',
      query.to || 'NGN',
      query.amount || '1',
    );
    return { success: true, data: result };
  }

  @Get('history')
  @ApiOperation({ summary: 'Get exchange rate history' })
  @ApiQuery({ name: 'pair', required: false, description: 'Filter by currency pair' })
  @ApiQuery({ name: 'from', required: false, description: 'Start date (ISO string)' })
  @ApiQuery({ name: 'to', required: false, description: 'End date (ISO string)' })
  @ApiQuery({ name: 'page', required: false, description: 'Page number' })
  @ApiQuery({ name: 'limit', required: false, description: 'Items per page' })
  async getHistory(@Query() query: QueryExchangeRateHistoryDto) {
    return this.exchangeRatesService.getHistory(query);
  }

  @Get(':base/:quote')
  @ApiOperation({ summary: 'Get current rate for a specific pair' })
  async getRateByPair(@Param('base') base: string, @Param('quote') quote: string) {
    const rate = await this.exchangeRatesService.getRateByPair(
      `${base}/${quote}`.toUpperCase(),
    );
    return {
      success: true,
      data: rate,
    };
  }
}
