import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('federation_addresses')
@Index('UQ_federation_addresses_name_domain_active', ['name', 'domain'], {
  unique: true,
  where: '"isActive" = true',
})
export class FederationAddress {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 255 })
  domain: string;

  @Column({ type: 'varchar', length: 255 })
  stellarAddress: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  memoType?: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  memo?: string;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
