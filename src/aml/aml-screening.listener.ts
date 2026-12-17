import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { UsersService } from '../users/users.service';
import { AmlGateService } from './aml-gate.service';

/** Screens customers when they submit KYC and again when it is approved. */
@Injectable()
export class AmlScreeningListener {
  private readonly logger = new Logger(AmlScreeningListener.name);

  constructor(
    private readonly gate: AmlGateService,
    private readonly users: UsersService,
  ) {}

  @OnEvent('kyc.submitted', { async: true })
  onSubmitted(event: { userId: string }): Promise<void> {
    return this.screen(event.userId, 'kyc.submitted');
  }

  @OnEvent('kyc.reviewed', { async: true })
  async onReviewed(event: { userId: string; status: string }): Promise<void> {
    if (event.status !== 'approved') return;
    await this.screen(event.userId, 'kyc.approved');
  }

  private async screen(userId: string, trigger: string): Promise<void> {
    try {
      const user = await this.users.findByIdOrNull(userId);
      if (!user) return;
      await this.gate.screenCustomer(
        userId,
        `${user.firstName} ${user.lastName}`.trim(),
        trigger,
      );
    } catch (error) {
      this.logger.error(
        `AML screening on ${trigger} failed for ${userId}: ${(error as Error).message}`,
      );
    }
  }
}
