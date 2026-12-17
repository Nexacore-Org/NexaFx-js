export const DEFAULT_SUPPORTED_CURRENCY_CODES = ['USD', 'EUR', 'GBP', 'NGN'] as const;

export type SupportedCurrencyCode =
  (typeof DEFAULT_SUPPORTED_CURRENCY_CODES)[number];

export interface CurrencyMetadata {
  code: string;
  symbol: string;
  decimalPlaces: number;
  flagEmoji: string;
}

const DEFAULT_CURRENCY_METADATA: Record<string, Omit<CurrencyMetadata, 'code'>> = {
  USD: { symbol: '$', decimalPlaces: 2, flagEmoji: '🇺🇸' },
  EUR: { symbol: '€', decimalPlaces: 2, flagEmoji: '🇪🇺' },
  GBP: { symbol: '£', decimalPlaces: 2, flagEmoji: '🇬🇧' },
  NGN: { symbol: '₦', decimalPlaces: 2, flagEmoji: '🇳🇬' },
};

export function normalizeCurrencyCode(currency: string): string {
  return currency.trim().toUpperCase();
}

function parseConfiguredCurrencies(): string[] {
  const raw = process.env.SUPPORTED_CURRENCIES;
  if (!raw || !raw.trim()) {
    return [...DEFAULT_SUPPORTED_CURRENCY_CODES];
  }
  const parsed = raw
    .split(',')
    .map((code) => normalizeCurrencyCode(code))
    .filter((code) => code.length > 0);
  return parsed.length > 0 ? Array.from(new Set(parsed)) : [...DEFAULT_SUPPORTED_CURRENCY_CODES];
}

function parseConfiguredMetadata(): Record<string, Omit<CurrencyMetadata, 'code'>> {
  const raw = process.env.SUPPORTED_CURRENCY_METADATA;
  if (!raw || !raw.trim()) {
    return { ...DEFAULT_CURRENCY_METADATA };
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, Partial<Omit<CurrencyMetadata, 'code'>>>;
    const merged: Record<string, Omit<CurrencyMetadata, 'code'>> = { ...DEFAULT_CURRENCY_METADATA };
    for (const [code, meta] of Object.entries(parsed)) {
      const normalized = normalizeCurrencyCode(code);
      merged[normalized] = {
        symbol: meta.symbol ?? normalized,
        decimalPlaces: typeof meta.decimalPlaces === 'number' ? meta.decimalPlaces : 2,
        flagEmoji: meta.flagEmoji ?? '',
      };
    }
    return merged;
  } catch {
    return { ...DEFAULT_CURRENCY_METADATA };
  }
}

export class SupportedCurrenciesProvider {
  private readonly codes: string[];
  private readonly codeSet: Set<string>;
  private readonly metadata: Record<string, Omit<CurrencyMetadata, 'code'>>;

  constructor() {
    this.codes = parseConfiguredCurrencies();
    this.codeSet = new Set<string>(this.codes);
    this.metadata = parseConfiguredMetadata();
  }

  getSupportedCurrencies(): string[] {
    return [...this.codes];
  }

  isSupported(currency: string): boolean {
    return this.codeSet.has(normalizeCurrencyCode(currency));
  }

  getMetadata(currency: string): CurrencyMetadata {
    const code = normalizeCurrencyCode(currency);
    const meta = this.metadata[code] ?? {
      symbol: code,
      decimalPlaces: 2,
      flagEmoji: '',
    };
    return { code, ...meta };
  }
}

export const supportedCurrenciesProvider = new SupportedCurrenciesProvider();

export const SUPPORTED_CURRENCY_CODES = supportedCurrenciesProvider.getSupportedCurrencies();

export const SUPPORTED_CURRENCY_SET = new Set<string>(SUPPORTED_CURRENCY_CODES);

export function isSupportedCurrency(currency: string): boolean {
  return supportedCurrenciesProvider.isSupported(currency);
}
