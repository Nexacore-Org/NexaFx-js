import { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing populated wallet_transactions."searchVector", so text search matched no rows. */
export class AddWalletTransactionSearchVector1760100000000 implements MigrationInterface {
  name = 'AddWalletTransactionSearchVector1760100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('wallet_transactions'))) return;

    await queryRunner.query(
      `ALTER TABLE "wallet_transactions" ADD COLUMN IF NOT EXISTS "searchVector" tsvector`,
    );
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION wallet_transactions_search_vector() RETURNS trigger AS $$
      BEGIN
        NEW."searchVector" := to_tsvector('simple', concat_ws(' ',
          NEW."description", NEW."externalId", NEW."toAddress", NEW."fromAddress"));
        RETURN NEW;
      END
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS wallet_transactions_search_vector ON "wallet_transactions"`,
    );
    await queryRunner.query(`
      CREATE TRIGGER wallet_transactions_search_vector BEFORE INSERT OR UPDATE ON "wallet_transactions"
      FOR EACH ROW EXECUTE FUNCTION wallet_transactions_search_vector()
    `);
    // Fire the trigger for existing rows.
    await queryRunner.query(`UPDATE "wallet_transactions" SET "searchVector" = NULL`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_wallet_transactions_search_gin" ON "wallet_transactions" USING GIN ("searchVector")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('wallet_transactions'))) return;
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_wallet_transactions_search_gin"`);
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS wallet_transactions_search_vector ON "wallet_transactions"`,
    );
    await queryRunner.query(`DROP FUNCTION IF EXISTS wallet_transactions_search_vector()`);
  }
}
