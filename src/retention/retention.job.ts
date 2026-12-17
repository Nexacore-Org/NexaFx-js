import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { ClusterCron } from '../common/locks/cluster-cron.decorator';
import { deleteInBatches } from './batched-delete';

const TARGETS = [
  {
    table: 'activity_feed_items',
    key: 'retention.activityFeedDays',
    days: 365,
  },
  {
    table: 'scheduled_report_runs',
    key: 'retention.scheduledReportRunDays',
    days: 90,
  },
  {
    table: 'rate_alert_history',
    key: 'retention.rateAlertHistoryDays',
    days: 365,
  },
] as const;

/** Nightly pruning for tables that grow with every user action. */
@Injectable()
export class RetentionJob {
  private readonly logger = new Logger(RetentionJob.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  @ClusterCron(CronExpression.EVERY_DAY_AT_4AM, 'retention:platform-tables')
  async run(): Promise<void> {
    for (const target of TARGETS) {
      const days = this.config.get<number>(target.key) ?? target.days;
      if (!(days > 0)) continue;
      const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      try {
        const deleted = await deleteInBatches(async (limit) => {
          // Table names come from the constant above, never from input.
          const rows: unknown[] = await this.dataSource.query(
            `WITH gone AS (DELETE FROM "${target.table}" WHERE "id" IN (SELECT "id" FROM "${target.table}" WHERE "createdAt" < $1 LIMIT $2) RETURNING 1) SELECT * FROM gone`,
            [cutoff, limit],
          );
          return rows.length;
        });
        this.logger.log(`Pruned ${deleted} row(s) from ${target.table}`);
      } catch (error) {
        this.logger.error(
          `Retention failed for ${target.table}: ${(error as Error).message}`,
        );
      }
    }
  }
}
