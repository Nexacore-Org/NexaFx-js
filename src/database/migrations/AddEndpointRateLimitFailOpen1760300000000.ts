import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEndpointRateLimitFailOpen1760300000000 implements MigrationInterface {
  name = 'AddEndpointRateLimitFailOpen1760300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "endpoint_rate_limit_configs" ADD COLUMN IF NOT EXISTS "failOpen" boolean NOT NULL DEFAULT true`,
    );
    // Credential endpoints stay closed when the counter store is down.
    await queryRunner.query(
      `UPDATE "endpoint_rate_limit_configs" SET "failOpen" = false WHERE "endpoint" LIKE '%/auth/%'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "endpoint_rate_limit_configs" DROP COLUMN IF EXISTS "failOpen"`,
    );
  }
}
