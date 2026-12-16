import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AmlAlert } from './aml-alert.entity';
import { AmlRiskLevel, AmlScreening } from './aml-screening.entity';
import { AmlScreeningService } from './aml-screening.service';

export const AML_SCREENING_FLAGGED = 'aml.screening.flagged';

/** Turns a screening result into an alert, an audit entry and a decision. */
@Injectable()
export class AmlGateService {
  private readonly logger = new Logger(AmlGateService.name);

  constructor(
    private readonly screening: AmlScreeningService,
    @InjectRepository(AmlAlert)
    private readonly alerts: Repository<AmlAlert>,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly config: ConfigService,
  ) {}

  /** Screens the counterparty before any money moves. */
  async assertTransferAllowed(input: {
    senderId: string;
    counterpartyName: string;
    amount: number;
    currency: string;
  }): Promise<void> {
    const result = await this.screening.screenTransaction({
      userId: input.senderId,
      transactionId: null,
      amount: input.amount,
      currency: input.currency,
      counterpartyName: input.counterpartyName,
    });
    if (!this.isHit(result)) return;

    await this.flag(input.senderId, result, 'transfer');
    if (this.config.get<boolean>('aml.blockOnSanctionsMatch') !== false) {
      // Deliberately vague: telling the customer why would be tipping off.
      throw new ForbiddenException(
        'This transaction cannot be completed. Please contact support.',
      );
    }
  }

  async screenCustomer(
    userId: string,
    fullName: string,
    trigger: string,
    dateOfBirth?: string,
  ): Promise<void> {
    const result = await this.screening.screenUser({
      userId,
      fullName,
      dateOfBirth,
    });
    if (this.isHit(result)) await this.flag(userId, result, trigger);
  }

  private isHit(result: AmlScreening): boolean {
    return (
      result.flags.includes('sanctions_match') ||
      result.riskLevel === AmlRiskLevel.CRITICAL
    );
  }

  private async flag(
    userId: string,
    result: AmlScreening,
    trigger: string,
  ): Promise<void> {
    const metadata = { screeningId: result.id, trigger, flags: result.flags };
    try {
      const alert = await this.alerts.save(
        this.alerts.create({
          userId,
          ruleTriggered: 'screening_match',
          riskScore: result.riskScore,
          metadata,
        }),
      );
      await this.audit.log({
        userId,
        action: AML_SCREENING_FLAGGED,
        entityType: 'aml_screening',
        entityId: result.id,
        after: metadata,
      });
      this.events.emit(AML_SCREENING_FLAGGED, { userId, ...metadata });
      this.events.emit('aml.alert.created', alert);
    } catch (error) {
      // The block decision must still apply if record keeping fails.
      this.logger.error(
        `Could not record AML hit for ${userId}: ${(error as Error).message}`,
      );
    }
  }
}
