import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { RefreshToken } from '../auth/refresh-token.entity';
import { TransactionEvent } from '../common/events/transaction-events';
import { ExchangeRateService } from '../fx/exchange-rate.service';
import { Transaction } from '../transactions/transaction.entity';
import { ReferralService } from './referral.service';

/**
 * Qualifies a pending referral on the referee's first completed transaction
 * that is large enough (and, optionally, pays it out).
 */
@Injectable()
export class ReferralQualificationListener {
  private readonly logger = new Logger(ReferralQualificationListener.name);

  constructor(
    private readonly referrals: ReferralService,
    private readonly config: ConfigService,
    private readonly rates: ExchangeRateService,
    @InjectRepository(Transaction)
    private readonly transactions: Repository<Transaction>,
    @InjectRepository(RefreshToken)
    private readonly sessions: Repository<RefreshToken>,
  ) {}

  @OnEvent('auth.registered', { async: true })
  async handleRegistration(event: {
    userId: string;
    referralCode: string;
  }): Promise<void> {
    try {
      await this.referrals.applyCode(event.referralCode, event.userId);
    } catch (error) {
      this.logger.warn(
        `Referral code not applied for ${event.userId}: ${(error as Error).message}`,
      );
    }
  }

  @OnEvent(TransactionEvent.COMPLETED, { async: true })
  @OnEvent(TransactionEvent.DEPOSIT_COMPLETED, { async: true })
  @OnEvent(TransactionEvent.SWAP_COMPLETED, { async: true })
  async handle(event: {
    transactionId: string;
    userId?: string;
    senderId?: string;
    receiverId?: string;
  }): Promise<void> {
    const refereeId = event.userId ?? event.senderId;
    if (!refereeId) return;

    try {
      const referral = await this.referrals.findPendingByReferee(refereeId);
      if (!referral) return;
      // Money bounced between the pair proves nothing.
      if (event.receiverId === referral.referrerId) return;

      if (!(await this.isLargeEnough(event.transactionId))) return;

      if (await this.sharesLoginIp(referral.referrerId, refereeId)) {
        this.logger.warn(
          `Referral ${referral.id} held: referrer and referee share a login IP`,
        );
        return;
      }

      await this.referrals.qualifyReferral(referral.id);
      if (this.config.get<boolean>('referral.autoReward')) {
        await this.referrals.rewardReferral(referral.id);
      }
    } catch (error) {
      this.logger.error(
        `Referral qualification failed for ${refereeId}: ${(error as Error).message}`,
      );
    }
  }

  private async isLargeEnough(transactionId: string): Promise<boolean> {
    const minimum =
      this.config.get<number>('referral.qualifyingAmountUsd') ?? 10;
    const tx = await this.transactions.findOne({
      where: { id: transactionId },
    });
    if (!tx) return false;
    const currency = tx.currency.toUpperCase();
    const rate =
      currency === 'USD'
        ? 1
        : (await this.rates.getRate(currency, 'USD')).rate;
    return Number(tx.amount) * rate >= minimum;
  }

  private async sharesLoginIp(
    referrerId: string,
    refereeId: string,
  ): Promise<boolean> {
    if (this.config.get<boolean>('referral.blockSharedIp') === false) {
      return false;
    }
    const rows = await this.sessions.find({
      where: { userId: In([referrerId, refereeId]) },
    });
    const ipsOf = (userId: string) =>
      new Set(
        rows
          .filter((row) => row.userId === userId && row.ipAddress)
          .map((row) => row.ipAddress),
      );
    const referrerIps = ipsOf(referrerId);
    return [...ipsOf(refereeId)].some((ip) => referrerIps.has(ip));
  }
}
