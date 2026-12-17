import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import {
  SupportTicketEntity,
  TicketStatus,
} from '../entities/support-ticket.entity';
import { TicketMessageEntity } from '../entities/ticket-message.entity';
import { CreateSupportTicketDto } from '../dto/create-support-ticket.dto';
import { ListSupportTicketsDto } from '../dto/list-support-tickets.dto';
import { ListTicketMessagesDto } from '../dto/list-ticket-messages.dto';
import { MAX_TICKET_MESSAGE_LENGTH } from '../dto/create-ticket-message.dto';
import {
  LegacySupportTicketEvents,
  SupportTicketAssignedEvent,
  SupportTicketCreatedEvent,
  SupportTicketEvents,
  SupportTicketMessageAddedEvent,
  SupportTicketStatusChangedEvent,
} from '../support-ticket.events';
import { UsersService } from '../../../users/users.service';
import { UserRole } from '../../../users/user.entity';

export const MAX_MESSAGES_PER_TICKET = 500;
export const REOPEN_WINDOW_DAYS = 7;

const ALLOWED_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  [TicketStatus.OPEN]: [
    TicketStatus.IN_PROGRESS,
    TicketStatus.WAITING_CUSTOMER,
    TicketStatus.RESOLVED,
    TicketStatus.CLOSED,
  ],
  [TicketStatus.IN_PROGRESS]: [
    TicketStatus.WAITING_CUSTOMER,
    TicketStatus.RESOLVED,
    TicketStatus.CLOSED,
  ],
  [TicketStatus.WAITING_CUSTOMER]: [
    TicketStatus.IN_PROGRESS,
    TicketStatus.RESOLVED,
    TicketStatus.CLOSED,
  ],
  [TicketStatus.RESOLVED]: [TicketStatus.CLOSED],
  [TicketStatus.CLOSED]: [],
};

@Injectable()
export class SupportTicketsService {
  constructor(
    @InjectRepository(SupportTicketEntity)
    private readonly ticketRepo: Repository<SupportTicketEntity>,
    @InjectRepository(TicketMessageEntity)
    private readonly messageRepo: Repository<TicketMessageEntity>,
    private readonly usersService: UsersService,
    private readonly events: EventEmitter2,
  ) {}

  async create(
    userId: string,
    dto: CreateSupportTicketDto,
  ): Promise<SupportTicketEntity> {
    const ticket = this.ticketRepo.create({
      userId,
      subject: dto.subject,
      description: dto.description,
      priority: dto.priority ?? 'medium',
      status: TicketStatus.OPEN,
    });
    const saved = await this.ticketRepo.save(ticket);
    const payload: SupportTicketCreatedEvent = {
      ticketId: saved.id,
      userId,
      subject: dto.subject,
      priority: saved.priority,
    };
    this.events.emit(SupportTicketEvents.CREATED, payload);
    this.events.emit(LegacySupportTicketEvents.CREATED, payload);
    return saved;
  }

  async findAll(userId: string, dto: ListSupportTicketsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const qb = this.ticketRepo
      .createQueryBuilder('t')
      .where('t.userId = :userId', { userId })
      .orderBy('t.createdAt', 'DESC');

    this.applyFilters(qb, dto);

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data, total, page, limit };
  }

  async findAllForStaff(dto: ListSupportTicketsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const qb = this.ticketRepo
      .createQueryBuilder('t')
      .orderBy('t.createdAt', 'DESC');

    this.applyFilters(qb, dto);

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data, total, page, limit };
  }

  private applyFilters(
    qb: SelectQueryBuilder<SupportTicketEntity>,
    dto: ListSupportTicketsDto,
  ): void {
    if (dto.status) {
      qb.andWhere('t.status = :status', { status: dto.status });
    }
    if (dto.assignedTo) {
      qb.andWhere('t.assignedTo = :assignedTo', { assignedTo: dto.assignedTo });
    }
    if (dto.priority) {
      qb.andWhere('t.priority = :priority', { priority: dto.priority });
    }
  }

  async findOne(id: string, userId: string): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    if (ticket.userId !== userId) {
      throw new ForbiddenException('Access denied');
    }
    return ticket;
  }

  async findOneForStaff(id: string): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    return ticket;
  }

  async assign(
    id: string,
    assignedTo: string,
    status?: TicketStatus,
    actorId?: string,
  ): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    if (ticket.status === TicketStatus.CLOSED) {
      throw new BadRequestException(
        'Closed tickets must be reopened before reassignment',
      );
    }

    const agent = await this.usersService.findByIdOrNull(assignedTo);
    if (
      !agent ||
      (agent.role !== UserRole.ADMIN && agent.role !== UserRole.COMPLIANCE)
    ) {
      throw new BadRequestException(
        'Tickets can only be assigned to a staff member',
      );
    }

    const from = ticket.status;
    if (status) {
      this.assertTransition(ticket.status, status);
      this.applyStatus(ticket, status);
    } else if (ticket.status === TicketStatus.OPEN) {
      ticket.status = TicketStatus.IN_PROGRESS;
    }

    ticket.assignedTo = assignedTo;
    const saved = await this.ticketRepo.save(ticket);
    const payload: SupportTicketAssignedEvent = {
      ticketId: id,
      assignedTo,
      actorId,
    };
    this.events.emit(SupportTicketEvents.ASSIGNED, payload);
    if (from !== saved.status) {
      this.emitStatusChanged(id, ticket.userId, from, saved.status, actorId);
    } else {
      this.events.emit(LegacySupportTicketEvents.UPDATED, payload);
    }
    return saved;
  }

  async changeStatus(
    id: string,
    status: TicketStatus,
    actorId?: string,
  ): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    const from = ticket.status;
    this.assertTransition(from, status);
    this.applyStatus(ticket, status);
    const saved = await this.ticketRepo.save(ticket);
    this.emitStatusChanged(id, ticket.userId, from, status, actorId);
    return saved;
  }

  async reopen(id: string, actorId?: string): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    if (ticket.status !== TicketStatus.CLOSED) {
      throw new BadRequestException('Only closed tickets can be reopened');
    }
    const anchor =
      ticket.closedAt ??
      ticket.resolvedAt ??
      ticket.updatedAt ??
      ticket.createdAt;
    const deadline = Date.now() - REOPEN_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    if (!anchor || new Date(anchor).getTime() < deadline) {
      throw new BadRequestException(
        `Closed tickets can only be reopened within ${REOPEN_WINDOW_DAYS} days`,
      );
    }
    this.applyStatus(ticket, TicketStatus.OPEN);
    const saved = await this.ticketRepo.save(ticket);
    this.emitStatusChanged(
      id,
      ticket.userId,
      TicketStatus.CLOSED,
      TicketStatus.OPEN,
      actorId,
    );
    return saved;
  }

  /** The ticket owner may close their own ticket; no reassignment or status edits. */
  async close(id: string, userId: string): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    if (ticket.userId !== userId) {
      throw new ForbiddenException('Access denied');
    }
    if (ticket.status !== TicketStatus.CLOSED) {
      const from = ticket.status;
      this.assertTransition(ticket.status, TicketStatus.CLOSED);
      this.applyStatus(ticket, TicketStatus.CLOSED);
      await this.ticketRepo.save(ticket);
      this.emitStatusChanged(
        id,
        ticket.userId,
        from,
        TicketStatus.CLOSED,
        userId,
      );
    }
    return ticket;
  }

  /** TypeORM skips `undefined` on save, so clearing needs an explicit null. */
  private applyStatus(ticket: SupportTicketEntity, status: TicketStatus): void {
    ticket.status = status;
    if (status === TicketStatus.RESOLVED) {
      ticket.resolvedAt = new Date();
    } else if (status === TicketStatus.CLOSED) {
      ticket.closedAt = new Date();
    } else {
      ticket.resolvedAt = null;
      ticket.closedAt = null;
    }
  }

  private assertTransition(from: TicketStatus, to: TicketStatus): void {
    if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
      throw new BadRequestException(
        `Cannot move a ticket from ${from} to ${to}`,
      );
    }
  }

  private emitStatusChanged(
    ticketId: string,
    userId: string,
    from: string,
    to: string,
    actorId?: string,
  ): void {
    const payload: SupportTicketStatusChangedEvent = {
      ticketId,
      userId,
      from,
      to,
      actorId,
    };
    this.events.emit(SupportTicketEvents.STATUS_CHANGED, payload);
    this.events.emit(LegacySupportTicketEvents.UPDATED, payload);
  }

  private async assertTicketAccess(
    ticketId: string,
    userId: string,
    isStaff = false,
  ): Promise<SupportTicketEntity> {
    const ticket = await this.ticketRepo.findOne({ where: { id: ticketId } });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }
    if (!isStaff && ticket.userId !== userId && ticket.assignedTo !== userId) {
      throw new ForbiddenException('Access denied');
    }
    return ticket;
  }

  async addMessage(
    ticketId: string,
    senderId: string,
    message: string,
    options: { asStaff?: boolean } = {},
  ): Promise<TicketMessageEntity> {
    const ticket = await this.assertTicketAccess(
      ticketId,
      senderId,
      options.asStaff,
    );

    const body = typeof message === 'string' ? message.trim() : '';
    if (!body || body.length > MAX_TICKET_MESSAGE_LENGTH) {
      throw new BadRequestException(
        'Message must be between 1 and 5000 characters',
      );
    }
    const isStaff = options.asStaff === true || ticket.userId !== senderId;

    // Lock the ticket so concurrent posts cannot pass the cap or a closure.
    const { saved, from, to } = await this.ticketRepo.manager.transaction(
      async (manager) => {
        const tickets = manager.getRepository(SupportTicketEntity);
        const messages = manager.getRepository(TicketMessageEntity);
        const locked = await tickets.findOne({
          where: { id: ticketId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!locked) {
          throw new NotFoundException('Support ticket not found');
        }
        if (locked.status === TicketStatus.CLOSED) {
          throw new ConflictException('This ticket is closed');
        }
        const count = await messages.count({ where: { ticketId } });
        if (count >= MAX_MESSAGES_PER_TICKET) {
          throw new BadRequestException(
            'This ticket has reached its message limit',
          );
        }
        const row = await messages.save(
          messages.create({ ticketId, senderId, message: body, isStaff }),
        );

        const before = locked.status;
        // A customer reply brings a waiting or resolved ticket back to work.
        if (
          !isStaff &&
          (before === TicketStatus.WAITING_CUSTOMER ||
            before === TicketStatus.RESOLVED)
        ) {
          this.applyStatus(locked, TicketStatus.IN_PROGRESS);
          await tickets.save(locked);
        }
        return { saved: row, from: before, to: locked.status };
      },
    );

    const payload: SupportTicketMessageAddedEvent = {
      ticketId,
      userId: ticket.userId,
      assignedTo: ticket.assignedTo,
      senderId,
      senderRole: isStaff ? 'staff' : 'customer',
    };
    this.events.emit(SupportTicketEvents.MESSAGE_ADDED, payload);
    if (from !== to) {
      this.emitStatusChanged(ticketId, ticket.userId, from, to, senderId);
    }
    return saved;
  }

  async getMessages(
    ticketId: string,
    userId: string,
    dto: ListTicketMessagesDto = {},
    options: { asStaff?: boolean } = {},
  ): Promise<{
    data: TicketMessageEntity[];
    total: number;
    page: number;
    limit: number;
  }> {
    await this.assertTicketAccess(ticketId, userId, options.asStaff);
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 50;
    const [data, total] = await this.messageRepo.findAndCount({
      where: { ticketId },
      order: { createdAt: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, total, page, limit };
  }
}
