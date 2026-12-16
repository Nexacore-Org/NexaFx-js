import { Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ClusterCron } from '../common/locks/cluster-cron.decorator';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'crypto';
import { In, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { User } from './user.entity';
import { DeviceToken } from '../notifications/device-token.entity';
import { Beneficiary } from '../beneficiaries/beneficiary.entity';
import { LoginHistory } from '../auth/login-history.entity';

const PAGE_SIZE = 200;

/** Rows that exist only to serve the account holder; deleted with the profile. */
const DEPENDENT_PERSONAL_DATA = [DeviceToken, Beneficiary, LoginHistory];

/**
 * Anonymises closed accounts once the retention period has passed.
 *
 * Scrubbed: personal fields on `users`.
 * Deleted: device tokens, beneficiaries and login history.
 * Retained: transactions, ledger entries, KYC documents and audit logs, which
 * financial-record and AML rules require. They point at the anonymous row.
 */
@Injectable()
export class AccountClosurePurgeJob {
  private readonly logger = new Logger(AccountClosurePurgeJob.name);

  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  @ClusterCron(CronExpression.EVERY_DAY_AT_MIDNIGHT, 'users:account-closure-purge')
  async purgeExpiredPersonalData(): Promise<{ purged: number; failed: number }> {
    const now = new Date();
    const failedIds: string[] = [];
    let purged = 0;

    for (;;) {
      // Purged rows drop out of the filter; failed ones are excluded so the loop ends.
      const page = await this.usersRepository.find({
        select: ['id'],
        // Soft-deleted rows are hidden by default, so ask for them explicitly.
        withDeleted: true,
        where: {
          piiPurgeAt: LessThanOrEqual(now),
          piiPurgedAt: IsNull(),
          ...(failedIds.length > 0 ? { id: Not(In(failedIds)) } : {}),
        },
        take: PAGE_SIZE,
      });
      if (page.length === 0) break;

      for (const { id } of page) {
        try {
          await this.purgeUser(id, now);
          purged += 1;
        } catch (error) {
          failedIds.push(id);
          this.logger.error(
            `Failed to purge account ${id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }

    if (purged > 0 || failedIds.length > 0) {
      this.logger.log(`Account purge: ${purged} anonymised, ${failedIds.length} failed`);
    }
    return { purged, failed: failedIds.length };
  }

  /** One transaction per account: the profile is only marked purged once its data is gone. */
  private async purgeUser(id: string, now: Date): Promise<void> {
    await this.usersRepository.manager.transaction(async (manager) => {
      for (const entity of DEPENDENT_PERSONAL_DATA) {
        await manager.delete(entity, { userId: id });
      }
      await manager.update(User, id, {
        email: `deleted-${id}@archived.local`,
        firstName: '[deleted]',
        lastName: '[deleted]',
        // Unusable credential: a random value that is not a valid bcrypt hash.
        passwordHash: `purged:${randomBytes(24).toString('hex')}`,
        isActive: false,
        piiPurgedAt: now,
      });
    });
  }
}
