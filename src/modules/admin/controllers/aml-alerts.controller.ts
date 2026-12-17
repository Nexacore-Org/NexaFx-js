import { ApiTags } from '@nestjs/swagger';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../../common/dtos/pagination-query.dto';
import { AdminGuard } from '../../auth/guards/admin.guard';

interface AmlAlertEntry {
  id: string;
  userId: string;
  type: string;
  severity: string;
  status: 'pending' | 'reviewed' | 'dismissed';
  createdAt: string;
}

/**
 * Admin endpoint exposing the AML alerts review queue.
 * Requires ADMIN role.
 */
class AmlAlertsQueryDto extends PaginationDto {
  @IsOptional()
  @IsString()
  status?: string;
}

@ApiTags('aml alerts')
@Controller('admin/aml-alerts')
@UseGuards(AdminGuard)
export class AmlAlertsController {
  @Get()
  getAmlAlerts(
    @Query() query: AmlAlertsQueryDto,
  ): { data: AmlAlertEntry[]; total: number; page: number; limit: number } {
    // Returns empty queue stub — wired to AML service in a full implementation
    return { data: [], total: 0, page: query.page ?? 1, limit: query.limit ?? 20 };
  }
}
