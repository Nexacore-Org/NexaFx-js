import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddTicketCloseAndStaffFlags1760500000000 implements MigrationInterface {
  name = 'AddTicketCloseAndStaffFlags1760500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "support_tickets" ADD COLUMN IF NOT EXISTS "closedAt" timestamp`,
    );
    await queryRunner.query(
      `ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "isStaff" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ticket_messages" DROP COLUMN IF EXISTS "isStaff"`,
    );
    await queryRunner.query(
      `ALTER TABLE "support_tickets" DROP COLUMN IF EXISTS "closedAt"`,
    );
  }
}
