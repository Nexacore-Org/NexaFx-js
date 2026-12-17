import { LedgerVerificationService } from './ledger-verification.service';

/**
 * Minimal in-memory query builder that mimics the subset of TypeORM
 * QueryBuilder API used by LedgerVerificationService.verify().
 *
 * It supports:
 *  - select(expr, alias)
 *  - where(condition, params)
 *  - andWhere(condition, params)
 *  - groupBy(...)
 *  - orderBy(...)
 *  - limit(n)
 *  - getRawMany()
 *
 * The fake repository stores rows and evaluates the aggregate query
 * against them so tests exercise the real service logic rather than
 * mocking the result.
 */

interface LedgerEntryRow {
  userId: string;
  currency: string;
  amount: string;
  direction: 'credit' | 'debit';
  balanceAfter: string;
  createdAt: Date;
}

interface WalletRow {
  id: string;
  userId: string;
  currency: string;
  balance: string;
}

class FakeQueryBuilder {
  private conditions: Array<{ sql: string; params: Record<string, unknown> }> = [];
  private limitValue: number | undefined;
  private orderColumn: string | undefined;
  private orderDirection: 'ASC' | 'DESC' = 'ASC';

  constructor(
    private readonly rows: LedgerEntryRow[],
    private readonly mode: 'aggregate' | 'latest',
  ) {}

  select(): this {
    return this;
  }

  where(sql: string, params: Record<string, unknown> = {}): this {
    this.conditions.push({ sql, params });
    return this;
  }

  andWhere(sql: string, params: Record<string, unknown> = {}): this {
    this.conditions.push({ sql, params });
    return this;
  }

  groupBy(): this {
    return this;
  }

  orderBy(column: string, direction: 'ASC' | 'DESC' = 'ASC'): this {
    this.orderColumn = column;
    this.orderDirection = direction;
    return this;
  }

  limit(n: number): this {
    this.limitValue = n;
    return this;
  }

  private matches(row: LedgerEntryRow): boolean {
    for (const { sql, params } of this.conditions) {
      const userId = params.userId as string | undefined;
      const currency = params.currency as string | undefined;
      if (userId !== undefined && row.userId !== userId) return false;
      if (currency !== undefined && row.currency !== currency) return false;
      // Ignore other predicates (e.g. status) — the fake ledger only
      // contains completed entries.
      void sql;
    }
    return true;
  }

  async getRawMany(): Promise<Array<Record<string, unknown>>> {
    const filtered = this.rows.filter((r) => this.matches(r));

    if (this.mode === 'latest') {
      const sorted = [...filtered].sort((a, b) => {
        const cmp = a.createdAt.getTime() - b.createdAt.getTime();
        return this.orderDirection === 'DESC' ? -cmp : cmp;
      });
      const limited = this.limitValue ? sorted.slice(0, this.limitValue) : sorted;
      return limited.map((r) => ({
        userId: r.userId,
        currency: r.currency,
        balanceAfter: r.balanceAfter,
      }));
    }

    // aggregate mode: group by userId + currency, sum credits - debits
    const groups = new Map<string, { userId: string; currency: string; total: number }>();
    for (const r of filtered) {
      const key = `${r.userId}::${r.currency}`;
      const existing = groups.get(key) ?? {
        userId: r.userId,
        currency: r.currency,
        total: 0,
      };
      const amount = Number(r.amount);
      existing.total += r.direction === 'credit' ? amount : -amount;
      groups.set(key, existing);
    }
    return Array.from(groups.values()).map((g) => ({
      userId: g.userId,
      currency: g.currency,
      total: String(g.total),
    }));
  }
}

class FakeLedgerEntryRepo {
  constructor(private readonly rows: LedgerEntryRow[]) {}

  createQueryBuilder(mode: 'aggregate' | 'latest' = 'aggregate'): FakeQueryBuilder {
    return new FakeQueryBuilder(this.rows, mode);
  }
}

class FakeWalletRepo {
  constructor(private readonly wallets: WalletRow[]) {}

  createQueryBuilder(): {
    where: (sql: string, params: Record<string, unknown>) => unknown;
    andWhere: (sql: string, params: Record<string, unknown>) => unknown;
    orderBy: (col: string, dir: 'ASC' | 'DESC') => unknown;
    limit: (n: number) => unknown;
    getMany: () => Promise<WalletRow[]>;
  } {
    const state: {
      afterId?: string;
      limit?: number;
    } = {};
    const builder = {
      where: (_sql: string, params: Record<string, unknown>) => {
        if (typeof params.afterId === 'string') state.afterId = params.afterId;
        return builder;
      },
      andWhere: () => builder,
      orderBy: () => builder,
      limit: (n: number) => {
        state.limit = n;
        return builder;
      },
      getMany: async () => {
        const sorted = [...this.wallets].sort((a, b) => a.id.localeCompare(b.id));
        const start = state.afterId
          ? sorted.findIndex((w) => w.id > state.afterId!)
          : 0;
        const from = start === -1 ? sorted.length : start;
        const slice = sorted.slice(from, from + (state.limit ?? sorted.length));
        return slice;
      },
    };
    return builder;
  }
}

class FakeAuditService {
  public readonly events: Array<{ action: string; payload: unknown }> = [];

  async log(action: string, payload: unknown): Promise<void> {
    this.events.push({ action, payload });
  }
}

class FakeVerificationResultRepo {
  public readonly saved: Array<Record<string, unknown>> = [];

  create(row: Record<string, unknown>): Record<string, unknown> {
    return row;
  }

  async save(row: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.saved.push(row);
    return row;
  }
}

function makeService(
  wallets: WalletRow[],
  entries: LedgerEntryRow[],
): {
  service: LedgerVerificationService;
  audit: FakeAuditService;
  results: FakeVerificationResultRepo;
} {
  const audit = new FakeAuditService();
  const results = new FakeVerificationResultRepo();
  const service = new LedgerVerificationService(
    new FakeWalletRepo(wallets) as never,
    new FakeLedgerEntryRepo(entries) as never,
    results as never,
    audit as never,
  );
  return { service, audit, results };
}

describe('LedgerVerificationService.verify', () => {
  const userId = 'user-1';
  const currency = 'USD';

  function seedHistory(): { wallets: WalletRow[]; entries: LedgerEntryRow[] } {
    const base = new Date('2024-01-01T00:00:00Z');
    const at = (minutes: number) => new Date(base.getTime() + minutes * 60_000);

    // Deposit 1000 -> balance 1000
    // Outgoing transfer 200 -> balance 800
    // Incoming transfer 150 -> balance 950
    // Fee 5 -> balance 945
    // Auto-sweep 45 -> balance 900
    // Archived row (should be ignored by verification)
    const entries: LedgerEntryRow[] = [
      { userId, currency, amount: '1000', direction: 'credit', balanceAfter: '1000', createdAt: at(1) },
      { userId, currency, amount: '200', direction: 'debit', balanceAfter: '800', createdAt: at(2) },
      { userId, currency, amount: '150', direction: 'credit', balanceAfter: '950', createdAt: at(3) },
      { userId, currency, amount: '5', direction: 'debit', balanceAfter: '945', createdAt: at(4) },
      { userId, currency, amount: '45', direction: 'debit', balanceAfter: '900', createdAt: at(5) },
    ];

    const wallets: WalletRow[] = [
      { id: 'wallet-1', userId, currency, balance: '900' },
    ];

    return { wallets, entries };
  }

  it('reports zero discrepancies for a wallet with sends, fees and sweeps', async () => {
    const { wallets, entries } = seedHistory();
    const { service, audit, results } = makeService(wallets, entries);

    const report = await service.verify();

    expect(report.discrepancies).toHaveLength(0);
    expect(audit.events).toHaveLength(0);
    expect(results.saved).toHaveLength(0);
  });

  it('reports exactly one discrepancy when a balance is tampered', async () => {
    const { wallets, entries } = seedHistory();
    // Tamper the wallet balance so it no longer matches the ledger.
    wallets[0].balance = '1234';

    const { service, audit, results } = makeService(wallets, entries);

    const report = await service.verify();

    expect(report.discrepancies).toHaveLength(1);
    expect(report.discrepancies[0]).toMatchObject({
      walletId: 'wallet-1',
      userId,
      currency,
    });
    expect(audit.events).toHaveLength(1);
    expect(results.saved).toHaveLength(1);
  });
});
