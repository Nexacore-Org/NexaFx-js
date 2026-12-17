import { MigrationInterface } from 'typeorm';

/**
 * Intentionally empty. AddRateAlertLifecycle1760100000000 runs first and
 * already creates this table, so the statements here never took effect. The
 * class stays because some databases have it recorded as applied.
 */
export class CreateRateAlertHistory1760100000003 implements MigrationInterface {
  name = 'CreateRateAlertHistory1760100000003';

  public async up(): Promise<void> {}

  public async down(): Promise<void> {}
}
