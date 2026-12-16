import { Controller, Get, Post, Body, Res, UseInterceptors } from '@nestjs/common';
import { CacheInterceptor, CacheKey, CacheTTL } from '@nestjs/cache-manager';
import { CurrenciesService } from './currencies.service';
import { ConvertIssuerDto } from './dto/convert-issuer.dto';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';

// Read when used, not at import, so values loaded from .env are honoured.
const supportedCurrenciesTtl = () =>
  parseInt(
    process.env.CACHE_SUPPORTED_CURRENCIES_TTL_SECONDS || '86400',
    10,
  );

@ApiTags('currencies')
@Controller('currencies')
export class CurrenciesController {
  constructor(private readonly currenciesService: CurrenciesService) {}

  @UseInterceptors(CacheInterceptor)
  @CacheKey('supported-currencies')
  @CacheTTL(supportedCurrenciesTtl)
  @Get()
  @ApiOperation({ summary: 'List supported currencies' })
  @ApiOkResponse({ description: 'Supported currencies' })
  getSupportedCurrencies(@Res({ passthrough: true }) res?: Response) {
    res?.setHeader(
      'Cache-Control',
      `public, max-age=${supportedCurrenciesTtl()}`,
    );
    return this.currenciesService.listSupportedCurrencies();
  }

  @Post('convert-issuer')
  @ApiOperation({ summary: 'Convert between two issuers of an asset' })
  @ApiCreatedResponse({ description: 'Converted amount and fee' })
  convertAssetIssuer(@Body() body: ConvertIssuerDto) {
    return this.currenciesService.convertAssetIssuer(body.code, body.fromIssuer, body.toIssuer, body.amount);
  }
}
