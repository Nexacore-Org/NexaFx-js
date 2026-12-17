import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt.guard';
import { Roles } from '../../../auth/decorators/roles.decorator';
import { Role } from '../../../auth/enums/role.enum';
import { ListSupportTicketsDto } from '../dto/list-support-tickets.dto';
import { UpdateTicketStatusDto } from '../dto/update-ticket-status.dto';
import { SupportTicketsService } from '../services/support-tickets.service';
import { CreateTicketMessageDto } from '../dto/create-ticket-message.dto';
import { ListTicketMessagesDto } from '../dto/list-ticket-messages.dto';
import { AuditService } from '../../../audit/audit.service';

interface AuthenticatedRequest {
  user?: { id?: string; sub?: string };
}

/** Agent queue: staff-only access to tickets across all customers. */
@ApiTags('Support Tickets (admin)')
@ApiBearerAuth('access-token')
@Controller('admin/support-tickets')
@UseGuards(JwtAuthGuard)
@Roles(Role.ADMIN, Role.COMPLIANCE)
export class AdminSupportTicketsController {
  constructor(
    private readonly supportTicketsService: SupportTicketsService,
    private readonly audit: AuditService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'Read any support ticket (staff only)' })
  async findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.supportTicketsService.findOneForStaff(id);
  }

  @Get(':id/messages')
  @ApiOperation({ summary: 'Read a ticket conversation (staff only)' })
  async getMessages(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(ValidationPipe) dto: ListTicketMessagesDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const actorId = req.user?.id ?? req.user?.sub ?? '';
    return this.supportTicketsService.getMessages(id, actorId, dto, {
      asStaff: true,
    });
  }

  @Post(':id/messages')
  @ApiOperation({ summary: 'Reply to any ticket (staff only)' })
  async reply(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(ValidationPipe) dto: CreateTicketMessageDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const actorId = req.user?.id ?? req.user?.sub ?? '';
    const message = await this.supportTicketsService.addMessage(
      id,
      actorId,
      dto.message,
      { asStaff: true },
    );
    await this.audit.log({
      userId: actorId,
      action: 'support_ticket.staff_reply',
      entityType: 'support_ticket',
      entityId: id,
    });
    return message;
  }

  @Get()
  @ApiOperation({ summary: 'List the support ticket queue' })
  @ApiOkResponse({ description: 'Paginated list of tickets' })
  async findAll(@Query(ValidationPipe) dto: ListSupportTicketsDto) {
    return this.supportTicketsService.findAllForStaff(dto);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Change a support ticket status (staff only)' })
  @ApiOkResponse({ description: 'Ticket status changed' })
  async changeStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(ValidationPipe) dto: UpdateTicketStatusDto,
    @Request() req: AuthenticatedRequest,
  ) {
    const actorId = req.user?.id ?? req.user?.sub ?? '';
    return this.supportTicketsService.changeStatus(id, dto.status, actorId);
  }

  @Post(':id/reopen')
  @ApiOperation({ summary: 'Reopen a recently closed ticket (staff only)' })
  @ApiOkResponse({ description: 'Ticket reopened' })
  async reopen(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Request() req: AuthenticatedRequest,
  ) {
    const actorId = req.user?.id ?? req.user?.sub ?? '';
    return this.supportTicketsService.reopen(id, actorId);
  }
}
