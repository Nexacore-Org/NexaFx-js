import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('currency_pairs')
export class CurrencyPair {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  baseCurrency: string;

  @Column({ type: 'varchar', length: 16 })
  quoteCurrency: string;

  /**
   * Spread expressed as a fraction (e.g. 0.005 = 0.5%).
   * Enforced to 0 <= spread < 0.2 at the DB layer so a bad admin input
   * can never produce a negative customer rate in applySpread.
   */
  @Column({ type: 'numeric', precision: 5, scale: 4, default: 0 })
  spread: number;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
