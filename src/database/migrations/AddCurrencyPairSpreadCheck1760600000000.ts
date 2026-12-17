import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCurrencyPairSpreadCheck1760600000000
  implements MigrationInterface
{
  name = 'AddCurrencyPairSpreadCheck1760600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // NOT VALID: enforced for new writes without failing on a bad legacy row.
    await queryRunner.query(
      `ALTER TABLE "currency_pairs" ADD CONSTRAINT "CHK_currency_pairs_spread" CHECK ("spreadPercent" >= 0 AND "spreadPercent" < 1) NOT VALID`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "currency_pairs" DROP CONSTRAINT IF EXISTS "CHK_currency_pairs_spread"`,
    );
  }
}
