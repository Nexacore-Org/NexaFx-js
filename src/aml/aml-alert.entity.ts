import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';

export enum AmlAlertStatus {
  OPEN = 'open',
  REVIEWED = 'reviewed',
  DISMISSED = 'dismissed',
  ESCALATED = 'escalated',
}

@Entity('aml_alerts')
@Index(['userId'])
@Index(['ruleTriggered'])
@Index(['createdAt'])
@Index(['status'])
export class AmlAlert {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;

  @Column()
  ruleTriggered: string;

  @Column({ type: 'int' })
  riskScore: number;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown>;

  @Column({
    type: 'varchar',
    length: 20,
    default: AmlAlertStatus.OPEN,
  })
  status: AmlAlertStatus;

  @Column({ type: 'uuid', nullable: true })
  reviewedBy: string | null;

  @Column({ type: 'text', nullable: true })
  reviewNotes: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reviewedAt: Date;

  @CreateDateColumn()
  createdAt: Date;
}
