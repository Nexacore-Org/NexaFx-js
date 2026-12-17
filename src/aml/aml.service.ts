import { DomainEvent } from '../common/events/domain-events';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThanOrEqual, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AmlAlert } from './aml-alert.entity';

export interface TransactionRecord {
  userId: string;
  amount: number;
  currency: string;
  receiverId?: string;
  executedAt: Date;
}

@Injectable()
export class AmlService {
  private readonly logger = new Logger(AmlService.name);

  constructor(
    @InjectRepository(AmlAlert)
    private readonly alertRepo: Repository<AmlAlert>,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
  ) {}

  async checkStructuring(
    userId: string,
    recentTxs: TransactionRecord[],
  ): Promise<void> {
    const threshold =
      this.config.get<number>('aml.structuringThreshold') ?? 10000;
    const windowHours =
      this.config.get<number>('aml.structuringWindowHours') ?? 24;
    const minCount = this.config.get<number>('aml.structuringMinCount') ?? 3;
    const riskWeight = this.config.get<number>('aml.riskScoreWeight') ?? 30;

    const cutoff = new Date(Date.now() - windowHours * 3600_000);
    const window = recentTxs.filter(
      (t) => t.userId === userId && t.executedAt >= cutoff && t.amount < threshold,
    );

    const total = window.reduce((s, t) => s + t.amount, 0);
    if (window.length >= minCount && total >= threshold) {
      await this.createAlert(userId, 'structuring', riskWeight, {
        txCount: window.length,
        total,
        threshold,
      }, windowHours);
    }
  }

  async checkSmurfing(
    userId: string,
    recentTxs: TransactionRecord[],
  ): Promise<void> {
    const windowHours =
      this.config.get<number>('aml.smurfingWindowHours') ?? 1;
    const minWallets =
      this.config.get<number>('aml.smurfingMinWallets') ?? 3;
    const variancePct =
      this.config.get<number>('aml.smurfingAmountVariancePct') ?? 5;
    const riskWeight = this.config.get<number>('aml.riskScoreWeight') ?? 30;

    const cutoff = new Date(Date.now() - windowHours * 3600_000);
    const window = recentTxs.filter(
      (t) => t.userId === userId && t.executedAt >= cutoff && t.receiverId,
    );

    if (window.length < minWallets) return;

    const amounts = window.map((t) => t.amount);
    const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
    const maxDeviation = Math.max(...amounts.map((a) => Math.abs(a - avg) / avg));

    const uniqueReceivers = new Set(window.map((t) => t.receiverId)).size;
    if (uniqueReceivers >= minWallets && maxDeviation <= variancePct / 100) {
      await this.createAlert(userId, 'smurfing', riskWeight, {
        uniqueReceivers,
        avgAmount: avg,
        variancePct: maxDeviation * 100,
      }, windowHours);
    }
  }

  async checkVelocityBurst(
    userId: string,
    recentTxs: TransactionRecord[],
  ): Promise<void> {
    const windowHours =
      this.config.get<number>('aml.velocityBurstWindowHours') ?? 1;
    const maxCount =
      this.config.get<number>('aml.velocityBurstMaxCount') ?? 10;
    const riskWeight = this.config.get<number>('aml.riskScoreWeight') ?? 30;

    const cutoff = new Date(Date.now() - windowHours * 3600_000);
    const count = recentTxs.filter(
      (t) => t.userId === userId && t.executedAt >= cutoff,
    ).length;

    if (count > maxCount) {
      await this.createAlert(userId, 'velocity-burst', riskWeight, {
        txCount: count,
        windowHours,
        maxCount,
      }, windowHours);
    }
  }

  private async createAlert(
    userId: string,
    ruleTriggered: string,
    riskScore: number,
    metadata: Record<string, unknown>,
    windowHours = 24,
  ): Promise<AmlAlert> {
    // One unreviewed alert per (user, rule) inside the rule's window: a burst
    // of qualifying transactions must not create a duplicate alert each time.
    const cutoff = new Date(Date.now() - windowHours * 3600_000);
    const existing = await this.alertRepo.findOne({
      where: {
        userId,
        ruleTriggered,
        reviewedAt: IsNull(),
        createdAt: MoreThanOrEqual(cutoff),
      },
    });
    if (existing) return existing;

    const alert = this.alertRepo.create({
      userId,
      ruleTriggered,
      riskScore,
      metadata,
    });
    let saved: AmlAlert;
    try {
      saved = await this.alertRepo.save(alert);
    } catch (err: any) {
      // Race-safe: the partial unique index on (userId, ruleTriggered) WHERE
      // status = 'open' rejects concurrent inserts. Return the winning row.
      if (err?.code === '23505' || err?.driverError?.code === '23505') {
        const winner = await this.alertRepo.findOne({
          where: { userId, ruleTriggered, reviewedAt: IsNull() },
        });
        if (winner) return winner;
      }
      throw err;
    }
    this.events.emit('aml.alert.created', saved);
    if (riskScore >= 50) {
      this.events.emit(DomainEvent.ADMIN_AML_FLAG, {
        type: 'aml-flag',
        severity: 'high',
        title: 'AML alert raised',
        message: `Rule ${ruleTriggered} fired with score ${riskScore}`,
        metadata: { userId, alertId: saved.id },
      });
    }
    return saved;
  }

  calculateTransactionFraudScore(amount: number, currency = 'USD', userAgeDays = 30) {
    let score = 0;
    const flags: string[] = [];
    if (amount >= 10000) {
      score += 50;
      flags.push('LARGE_AMOUNT');
    } else if (amount >= 5000) {
      score += 25;
      flags.push('MEDIUM_LARGE_AMOUNT');
    }
    if (userAgeDays < 7) {
      score += 30;
      flags.push('NEW_ACCOUNT');
    }
    const riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' = score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW';
    return { score, riskLevel, flags, currency };
  }
}
