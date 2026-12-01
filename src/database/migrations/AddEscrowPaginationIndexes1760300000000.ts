import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEscrowPaginationIndexes1760300000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_escrow_holds_payer_created"
      ON "escrow_holds" ("payerId", "createdAt", "id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_escrow_holds_payee_created"
      ON "escrow_holds" ("payeeId", "createdAt", "id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_escrow_holds_payer_created"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_escrow_holds_payee_created"`,
    );
  }
}
