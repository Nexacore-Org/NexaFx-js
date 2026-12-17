import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ListRateAlertsDto } from '../dto/list-rate-alerts.dto';
import { RateAlertHistoryService } from './rate-alert-history.service';

@ApiTags('rate alert history')
@ApiBearerAuth('access-token')
@Controller('rate-alerts/history')
@UseGuards(JwtAuthGuard)
export class RateAlertHistoryController {
  constructor(private readonly historyService: RateAlertHistoryService) {}

  @ApiOperation({ summary: 'Find all' })
  @ApiOkResponse({ description: 'Success' })
  @Get()
  findAll(@CurrentUser('sub') userId: string, @Query() dto: ListRateAlertsDto) {
    return this.historyService.findByUserId(
      userId,
      dto.page ?? 1,
      dto.limit ?? 20,
    );
  }
}
