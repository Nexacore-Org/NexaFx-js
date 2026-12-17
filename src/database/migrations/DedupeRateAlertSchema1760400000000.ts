import { MigrationInterface, QueryRunner } from 'typeorm';

/** One index per column set, under the names the entities declare. */
export class DedupeRateAlertSchema1760400000000 implements MigrationInterface {
  name = 'DedupeRateAlertSchema1760400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const statements = [
      `ALTER TABLE "rate_alerts" ALTER COLUMN "currencyPair" TYPE varchar(20)`,
      `CREATE INDEX IF NOT EXISTS "IDX_rate_alerts_user" ON "rate_alerts" ("userId")`,
      `CREATE INDEX IF NOT EXISTS "IDX_rate_alerts_currency_pair" ON "rate_alerts" ("currencyPair")`,
      `CREATE INDEX IF NOT EXISTS "IDX_rate_alert_history_currency_pair_created" ON "rate_alert_history" ("currencyPair", "createdAt")`,
      `DROP INDEX IF EXISTS "IDX_rate_alerts_user_id"`,
      `DROP INDEX IF EXISTS "IDX_rate_alerts_pair"`,
      `DROP INDEX IF EXISTS "IDX_rate_alert_history_pair_created"`,
    ];
    for (const statement of statements) {
      await queryRunner.query(statement);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const statements = [
      `CREATE INDEX IF NOT EXISTS "IDX_rate_alerts_user_id" ON "rate_alerts" ("userId")`,
      `CREATE INDEX IF NOT EXISTS "IDX_rate_alerts_pair" ON "rate_alerts" ("currencyPair")`,
      `CREATE INDEX IF NOT EXISTS "IDX_rate_alert_history_pair_created" ON "rate_alert_history" ("currencyPair", "createdAt")`,
      `DROP INDEX IF EXISTS "IDX_rate_alerts_user"`,
      `DROP INDEX IF EXISTS "IDX_rate_alerts_currency_pair"`,
      `DROP INDEX IF EXISTS "IDX_rate_alert_history_currency_pair_created"`,
    ];
    for (const statement of statements) {
      await queryRunner.query(statement);
    }
  }
}
