import { SUPPORTED_CURRENCY_CODES } from '../currencies/supported-currencies';

/**
 * Build the list of supported exchange-rate pairs from the configured
 * supported currency list instead of a hard-coded constant.
 *
 * Pairs are generated for every ordered combination of distinct currencies
 * (e.g. USD/EUR and EUR/USD) so that FX lookups stay in sync with the
 * currencies advertised by GET /currencies.
 */
export function buildSupportedExchangeRatePairs(
  currencies: readonly string[] = SUPPORTED_CURRENCY_CODES,
): string[] {
  const normalized = Array.from(
    new Set(currencies.map((code) => code.trim().toUpperCase()).filter(Boolean)),
  );

  const pairs: string[] = [];
  for (const base of normalized) {
    for (const quote of normalized) {
      if (base !== quote) {
        pairs.push(`${base}/${quote}`);
      }
    }
  }
  return pairs;
}

export const SUPPORTED_EXCHANGE_RATE_PAIRS: string[] =
  buildSupportedExchangeRatePairs();
export const SUPPORTED_EXCHANGE_RATE_PAIRS: string[] = [
  'USD/NGN',
  'USD/EUR',
  'USD/GBP',
  'EUR/NGN',
  'GBP/NGN',
];

export const SUPPORTED_EXCHANGE_RATE_CURRENCIES: string[] = [
  'USD',
  'NGN',
  'EUR',
  'GBP',
];
