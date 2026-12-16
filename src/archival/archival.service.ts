import { addMonthsClamped } from '../common/date/date-range';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

interface ArchivalTarget {
  sourceTable: string;
  archiveTable: string;
  dateColumn: string;
}

const TARGETS: ArchivalTarget[] = [
  { sourceTable: 'transactions', archiveTable: 'transactions_archive', dateColumn: 'createdAt' },
  { sourceTable: 'audit_logs', archiveTable: 'audit_logs_archive', dateColumn: 'createdAt' },
];

@Injectable()
export class ArchivalService {
  private readonly logger = new Logger(ArchivalService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  async archiveAll(): Promise<void> {
    const enabled = this.config.get<boolean>('archive.enabled');
    if (!enabled) {
      this.logger.log('Archival is disabled — skipping');
      return;
    }

    for (const target of TARGETS) {
      await this.archiveTable(target);
    }
  }

  private async archiveTable(target: ArchivalTarget): Promise<void> {
    const thresholdMonths =
      this.config.get<number>('archive.thresholdMonths') ?? 12;
    const batchSize = this.config.get<number>('archive.batchSize') ?? 500;
    const cutoff = addMonthsClamped(new Date(), -thresholdMonths);

    await this.ensureArchiveTable(target);
    // Name every column: `SELECT *` breaks once a migration adds one to the source.
    const columns = (await this.syncColumns(target)).map((name) => `"${name}"`).join(', ');

    let archived = 0;
    let batch: number;

    do {
      const result = await this.dataSource.query(
        `
        WITH moved AS (
          DELETE FROM "${target.sourceTable}"
          WHERE id IN (
            SELECT id FROM "${target.sourceTable}"
            WHERE "${target.dateColumn}" < $1
            LIMIT $2
          )
          RETURNING *
        ),
        inserted AS (
          INSERT INTO "${target.archiveTable}" (${columns}, "archivedAt")
          SELECT ${columns}, NOW()
          FROM moved
          RETURNING 1
        )
        SELECT COUNT(*)::int AS moved FROM inserted
        `,
        [cutoff, batchSize],
      );
      // Count the rows moved this iteration, not result.length (issue #1397).
      batch = Number(result?.[0]?.moved ?? 0);
      archived += batch;
    } while (batch === batchSize);

    this.logger.log(
      `Archived ${archived} records from ${target.sourceTable}`,
    );
  }

  /** Add columns the source gained since the archive was created; returns the source columns. */
  private async syncColumns(target: ArchivalTarget): Promise<string[]> {
    const columns: Array<{ name: string; type: string }> = await this.dataSource.query(
      `SELECT attname AS name, format_type(atttypid, atttypmod) AS type
       FROM pg_attribute
       WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped
       ORDER BY attnum`,
      [`"${target.sourceTable}"`],
    );
    for (const { name, type } of columns) {
      await this.dataSource.query(
        `ALTER TABLE "${target.archiveTable}" ADD COLUMN IF NOT EXISTS "${name}" ${type}`,
      );
    }
    return columns.map((c) => c.name);
  }

  private async ensureArchiveTable(target: ArchivalTarget): Promise<void> {
    await this.dataSource.query(
      `CREATE TABLE IF NOT EXISTS "${target.archiveTable}"
       (LIKE "${target.sourceTable}" INCLUDING ALL,
        "archivedAt" TIMESTAMP NOT NULL DEFAULT NOW())`,
    );
  }
}
