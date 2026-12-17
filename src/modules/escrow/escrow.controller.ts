import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../auth/authenticated-user.interface';
import { CreateEscrowDto } from './dto/create-escrow.dto';
import { EscrowService } from './escrow.service';
import { IdempotentRoute } from '../../idempotency/idempotency.decorator';

/** The acting user always comes from the authenticated principal, never from the body. */
@ApiTags('escrow')
@ApiBearerAuth('access-token')
@Controller('escrow')
export class EscrowController {
  constructor(private readonly escrow: EscrowService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Hold funds from the caller for a payee' })
  @IdempotentRoute()
  hold(@CurrentUser('id') payerId: string, @Body() dto: CreateEscrowDto) {
    return this.escrow.hold(payerId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Escrows where the caller is payer or payee' })
  list(
    @CurrentUser('id') userId: string,
    @Query('status') status?: string,
    @Query('role') role?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.escrow.listForUser(userId, {
      status,
      role,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single escrow hold (party or admin)' })
  detail(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.escrow.findByIdForUser(id, { id: user.id, role: user.role });
  }

  @Post(':id/release')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Release held funds to the payee (payer only)' })
  @IdempotentRoute()
  release(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.escrow.release(id, { id: user.id, role: user.role });
  }

  @Post(':id/refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refund held funds to the payer (payee or admin)' })
  @IdempotentRoute()
  refund(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.escrow.refund(id, { id: user.id, role: user.role });
  }
}
