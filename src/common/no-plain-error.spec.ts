import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC = join(__dirname, '..');

// Services whose plain errors are startup checks or internal/job failures.
const ALLOWED = [
  'common/encryption/encryption-key-boot-check.service.ts',
  'common/encryption/encryption.service.ts',
  'exchange-rates/exchange-rate-failover.service.ts',
  'mail/mail.service.ts',
  'modules/secrets/services/secrets.service.ts',
  'otp/otp.service.ts',
  'payments/payment-provider.service.ts',
  'scheduled-reports/scheduled-reports.service.ts',
  'stellar/stellar.service.ts',
  'tokens/refresh-tokens.service.ts',
  'transactions/transactions.service.ts',
];

function services(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return services(path);
    return name.endsWith('.service.ts') ? [path] : [];
  });
}

describe('services', () => {
  it('do not add plain Error throws on request paths', () => {
    const offenders = services(SRC)
      .filter((path) => /throw new Error\(/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path))
      .filter((path) => !ALLOWED.includes(path));

    expect(offenders).toEqual([]);
  });
});
