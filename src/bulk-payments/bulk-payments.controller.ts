import { PaginationDto } from '../common/dtos/pagination-query.dto';
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiParam,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../modules/auth/guards/jwt.guard';
import { BulkPaymentsService } from './bulk-payments.service';
import { CreateBulkPaymentDto } from './dto/create-bulk-payment.dto';
import { IdempotentRoute } from '../idempotency/idempotency.decorator';

@ApiTags('Bulk Payments')
@ApiBearerAuth('access-token')
@Controller('bulk-payments')
@UseGuards(JwtAuthGuard)
export class BulkPaymentsController {
  constructor(private readonly bulkPaymentsService: BulkPaymentsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a bulk payment' })
  @ApiCreatedResponse({ description: 'Bulk payment created and processing started' })
  @IdempotentRoute()
  async create(@Request() req: any, @Body() dto: CreateBulkPaymentDto) {
    const userId = req.user?.id;
    return this.bulkPaymentsService.create(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List bulk payments for the authenticated user' })
  @ApiOkResponse({ description: 'Paginated list of bulk payments' })
  async findAll(@Request() req: any, @Query() query: PaginationDto) {
    const userId = req.user?.id;
    return this.bulkPaymentsService.findAllByUser(userId, query.page, query.limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a specific bulk payment with items' })
  @ApiParam({ name: 'id', description: 'Bulk payment UUID' })
  @ApiOkResponse({ description: 'Bulk payment details with items' })
  async findOne(@Param('id', ParseUUIDPipe) id: string, @Request() req: any) {
    const userId = req.user?.id;
    return this.bulkPaymentsService.findOne(id, userId);
  }
}
