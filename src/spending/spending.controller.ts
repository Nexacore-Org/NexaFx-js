import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiOkResponse, ApiQuery } from '@nestjs/swagger';
import { SpendingService } from './spending.service';
import { CreateSpendingCategoryDto } from './dto/create-spending-category.dto';
import { CreateSpendingEntryDto } from './dto/create-spending-entry.dto';
import { QuerySpendingSummaryDto } from './dto/query-spending-summary.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { QuerySpendingEntriesDto } from './dto/query-spending-entries.dto';
import { JwtAuthGuard } from '../modules/auth/guards/jwt.guard';

@ApiTags('Spending')
@ApiBearerAuth('access-token')
@Controller('spending')
@UseGuards(JwtAuthGuard)
export class SpendingController {
  constructor(private readonly spendingService: SpendingService) {}

  @Get('summary')
  @ApiOperation({ summary: 'Get spending summary by period' })
  @ApiOkResponse({ description: 'Get spending summary by period' })
  @ApiQuery({ name: 'period', required: false, enum: ['week', 'month', 'year'] })
  @ApiQuery({ name: 'startDate', required: false })
  @ApiQuery({ name: 'endDate', required: false })
  async getSummary(@CurrentUser('id') userId: string, @Query() query: QuerySpendingSummaryDto) {
    return this.spendingService.getSummary(userId, query);
  }

  @Get('categories')
  @ApiOperation({ summary: 'List spending categories' })
  @ApiOkResponse({ description: 'List spending categories' })
  async getCategories(@CurrentUser('id') userId: string) {
    return this.spendingService.getCategories(userId);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Create a spending category' })
  @ApiOkResponse({ description: 'Create a spending category' })
  async createCategory(@CurrentUser('id') userId: string, @Body() dto: CreateSpendingCategoryDto) {
    return this.spendingService.createCategory(userId, dto);
  }

  @Delete('categories/:id')
  @ApiOperation({ summary: 'Delete a spending category' })
  @ApiOkResponse({ description: 'Delete a spending category' })
  async deleteCategory(@CurrentUser('id') userId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.spendingService.deleteCategory(userId, id);
    return { message: 'Category deleted successfully.' };
  }

  @Post('entries')
  @ApiOperation({ summary: 'Create a spending entry' })
  @ApiOkResponse({ description: 'Create a spending entry' })
  async createEntry(@CurrentUser('id') userId: string, @Body() dto: CreateSpendingEntryDto) {
    return this.spendingService.createEntry(userId, dto);
  }

  @Get('entries')
  @ApiOperation({ summary: 'List spending entries' })
  @ApiOkResponse({ description: '{ success, data, meta: { page, limit, total, totalPages } }' })
  async getEntries(@CurrentUser('id') userId: string, @Query() query: QuerySpendingEntriesDto) {
    return this.spendingService.getEntries(userId, query);
  }
}
