import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { MailService } from '../../../mail/mail.service';
import { EmailQueueService } from '../../../mail/email-queue.service';
import { UsersService } from '../../../users/users.service';
import {
  SupportTicketCreatedEvent,
  SupportTicketEvents,
  SupportTicketMessageAddedEvent,
  SupportTicketStatusChangedEvent,
} from '../support-ticket.events';

@Injectable()
export class SupportTicketMailListener {
  constructor(
    private readonly usersService: UsersService,
    private readonly mail: MailService,
    private readonly emailQueue: EmailQueueService,
  ) {}

  /** Tells the other side of the conversation that there is a reply. */
  @OnEvent(SupportTicketEvents.MESSAGE_ADDED)
  async handleMessageAdded(
    payload: SupportTicketMessageAddedEvent,
  ): Promise<void> {
    const recipientId =
      payload.senderRole === 'staff' ? payload.userId : payload.assignedTo;
    if (!recipientId) return;
    const user = await this.usersService.findByIdOrNull(recipientId);
    if (!user) return;
    const text = `There is a new reply on support ticket ${payload.ticketId}. Sign in to NexaFx to read it.`;
    const email = {
      to: user.email,
      subject: 'New reply on your support ticket',
      text,
      html: `<p>${text}</p>`,
    };
    if (!(await this.emailQueue.enqueue(email))) {
      await this.mail.sendRaw(email);
    }
  }

  @OnEvent(SupportTicketEvents.CREATED)
  async handleCreated(payload: SupportTicketCreatedEvent): Promise<void> {
    const user = await this.usersService.findByIdOrNull(payload.userId);
    if (!user) return;
    this.mail.sendSupportTicketCreatedEmail({
      to: user.email,
      fullName: `${user.firstName} ${user.lastName}`.trim(),
      ticketId: payload.ticketId,
      subject: payload.subject,
      category: payload.priority,
    });
  }

  @OnEvent(SupportTicketEvents.STATUS_CHANGED)
  async handleStatusChanged(
    payload: SupportTicketStatusChangedEvent,
  ): Promise<void> {
    const user = await this.usersService.findByIdOrNull(payload.userId);
    if (!user) return;
    this.mail.sendSupportTicketStatusUpdateEmail({
      to: user.email,
      fullName: `${user.firstName} ${user.lastName}`.trim(),
      ticketId: payload.ticketId,
      status: payload.to,
    });
  }
}
