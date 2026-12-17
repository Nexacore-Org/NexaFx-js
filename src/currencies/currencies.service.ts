import { Injectable, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  normalizeCurrencyCode,
  isSupportedCurrency,
  SUPPORTED_CURRENCY_CODES,
} from './supported-currencies';

export type CurrencyType = 'fiat' | 'crypto';

export interface SupportedCurrency {
  code: string;
  name: string;
  symbol: string;
  displayName: string;
  decimalPlaces: number;
  flagEmoji: string;
  type: CurrencyType;
}

const CURRENCY_METADATA: Record<string, SupportedCurrency> = {
  USD: {
    code: 'USD',
    name: 'US Dollar',
    symbol: '$',
    displayName: 'US Dollar',
    decimalPlaces: 2,
    flagEmoji: '🇺🇸',
    type: 'fiat',
  },
  EUR: {
    code: 'EUR',
    name: 'Euro',
    symbol: '€',
    displayName: 'Euro',
    decimalPlaces: 2,
    flagEmoji: '🇪🇺',
    type: 'fiat',
  },
  GBP: {
    code: 'GBP',
    name: 'British Pound',
    symbol: '£',
    displayName: 'British Pound Sterling',
    decimalPlaces: 2,
    flagEmoji: '🇬🇧',
    type: 'fiat',
  },
  NGN: {
    code: 'NGN',
    name: 'Nigerian Naira',
    symbol: '₦',
    displayName: 'Nigerian Naira',
    decimalPlaces: 2,
    flagEmoji: '🇳🇬',
    type: 'fiat',
  },
};

@Injectable()
export class CurrenciesService {
  constructor(private readonly config: ConfigService) {}

  private getConfiguredCurrencies(): string[] {
    return (
      this.config.get<string[]>('currencies.supported') ??
      [...SUPPORTED_CURRENCY_CODES]
    );
  }

  validateCurrencyActive(code: string): void {
    const normalized = normalizeCurrencyCode(code);
    const configured = this.getConfiguredCurrencies().map((c) =>
      normalizeCurrencyCode(c),
    );
    if (!configured.includes(normalized)) {
      throw new BadRequestException(`Currency ${code} is not supported`);
    }
  }

  listSupportedCurrencies(): SupportedCurrency[] {
    const supported = this.getConfiguredCurrencies();

    return supported.map((code) => {
      const normalizedCode = normalizeCurrencyCode(code);
      return (
        CURRENCY_METADATA[normalizedCode] ?? {
          code: normalizedCode,
          name: normalizedCode,
          symbol: normalizedCode,
          displayName: normalizedCode,
          decimalPlaces: 2,
          flagEmoji: '',
          type: 'fiat' as CurrencyType,
        }
      );
    });
  }

  convertAssetIssuer(code: string, fromIssuer: string, toIssuer: string, amount: number) {
    if (fromIssuer === toIssuer) return { amount, rate: 1.0, fee: 0 };
    return {
      convertedAmount: Number((amount * 0.999).toFixed(4)),
      rate: 1.0,
      fee: Number((amount * 0.001).toFixed(4)),
      fromIssuer,
      toIssuer,
      code,
    };
  }
}
