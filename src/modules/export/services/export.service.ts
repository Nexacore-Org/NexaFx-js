import { Injectable } from '@nestjs/common';
import { TransactionsService } from '../../../transactions/transactions.service';
import { WalletsService } from '../../../wallet/wallets.service';
import { CsvValue, toCsvRow } from '../../../common/csv/csv.util';
import { ExportTransactionsDto, ExportBalancesDto } from '../dto/export.dto';

const PAGE_SIZE = 100;
const TRANSACTION_COLUMNS = ['id', 'amount', 'currency', 'status', 'reference', 'createdAt'] as const;
const BALANCE_COLUMNS = ['id', 'currency', 'balance', 'label', 'createdAt'] as const;

type Row = Record<string, CsvValue>;

@Injectable()
export class ExportService {
  constructor(
    private readonly transactionsService: TransactionsService,
    private readonly walletsService: WalletsService,
  ) {}

  /**
   * The caller's transactions as CSV or JSON text, produced one page at a time.
   * Only allow-listed columns are emitted: history rows carry sender and
   * receiver entities that must never leave the server.
   */
  async *exportTransactions(userId: string, dto: ExportTransactionsDto): AsyncGenerator<string> {
    // findHistory treats a missing userId as "everyone".
    if (!userId) throw new Error('exportTransactions requires a user id');

    const csv = dto.format === 'csv';
    yield csv ? toCsvRow(TRANSACTION_COLUMNS) + '\r\n' : '{"success":true,"data":[';

    let page = 1;
    let written = 0;
    for (;;) {
      const { items, total, limit } = await this.transactionsService.findHistory({
        userId,
        startDate: dto.from,
        endDate: dto.to,
        page,
        limit: PAGE_SIZE,
      });
      for (const item of items) {
        const row = pick(item as unknown as Row, TRANSACTION_COLUMNS);
        if (csv) yield toCsvRow(TRANSACTION_COLUMNS.map((c) => row[c])) + '\r\n';
        else yield (written ? ',' : '') + JSON.stringify(row);
        written += 1;
      }
      if (items.length === 0 || page * limit >= total) break;
      page += 1;
    }

    if (!csv) yield ']}';
  }

  async exportBalances(userId: string, dto: ExportBalancesDto) {
    const balances = await this.walletsService.getBalancesForAccount(userId);
    const data = balances.map((b) => pick(b as unknown as Row, BALANCE_COLUMNS));

    if (dto.format === 'csv') {
      return [BALANCE_COLUMNS, ...data.map((row) => BALANCE_COLUMNS.map((c) => row[c]))]
        .map((values) => toCsvRow(values) + '\r\n')
        .join('');
    }
    return { success: true, data };
  }
}

function pick(source: Row, columns: readonly string[]): Row {
  return Object.fromEntries(columns.map((c) => [c, source[c]]));
}
