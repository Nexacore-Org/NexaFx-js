import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('exchange_rate_cache')
@Index('idx_exchange_rate_cache_pair', ['pair'])
@Index('idx_exchange_rate_cache_expires_at', ['expiresAt'])
export class ExchangeRateCacheEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 20 })
  pair: string;

  @Column({ type: 'decimal', precision: 18, scale: 8 })
  rate: number;

  @Column({ type: 'varchar', length: 50 })
  source: string;

  @CreateDateColumn()
  cachedAt: Date;

  @Column({ type: 'timestamp' })
  expiresAt: Date;

  /**
   * Marks a row that is being served as a fallback after its expiry
   * (e.g. when the upstream provider is unavailable). Consumers must
   * treat these rows as stale and refuse them for conversions beyond
   * the configured max-stale window.
   */
  @Column({ type: 'boolean', default: false })
  stale: boolean;
}
