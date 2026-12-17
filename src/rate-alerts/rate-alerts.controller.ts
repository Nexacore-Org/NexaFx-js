import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateRateAlertDto } from './dto/create-rate-alert.dto';
import { ListRateAlertsDto } from './dto/list-rate-alerts.dto';
import { RateAlertsService } from './rate-alerts.service';

@ApiTags('rate alerts')
@ApiBearerAuth('access-token')
@Controller('rate-alerts')
@UseGuards(JwtAuthGuard)
export class RateAlertsController {
  constructor(private readonly rateAlertsService: RateAlertsService) {}

  @ApiOperation({ summary: 'Create' })
  @ApiCreatedResponse({ description: 'Success' })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateRateAlertDto) {
    return this.rateAlertsService.create(userId, dto);
  }

  @ApiOperation({ summary: 'Find all' })
  @ApiOkResponse({ description: 'Success' })
  @Get()
  findAll(@CurrentUser('sub') userId: string, @Query() dto: ListRateAlertsDto) {
    return this.rateAlertsService.findByUser(
      userId,
      dto.page ?? 1,
      dto.limit ?? 20,
    );
  }

  @ApiOperation({ summary: 'Deactivate' })
  @ApiOkResponse({ description: 'Success' })
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deactivate(
    @CurrentUser('sub') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.rateAlertsService.deactivate(id, userId);
  }
}
