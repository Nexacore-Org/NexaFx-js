import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AdminGuard } from '../../auth/guards/admin.guard';
import { EndpointRateLimitService } from '../services/endpoint-rate-limit.service';
import {
  CreateEndpointRateLimitDto,
  UpdateEndpointRateLimitDto,
} from '../dto/endpoint-rate-limit.dto';

@ApiTags('endpoint rate limit')
@ApiBearerAuth('access-token')
@ApiTags('admin rate limits')
@Controller('admin/rate-limits/endpoint')
@UseGuards(AdminGuard)
export class EndpointRateLimitController {
  constructor(private readonly service: EndpointRateLimitService) {}

  @ApiOperation({ summary: 'List' })
  @ApiOkResponse({ description: 'Success' })
  @Get()
  list() {
    return this.service.listConfigs();
  }

  @ApiOperation({ summary: 'Create' })
  @ApiCreatedResponse({ description: 'Success' })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateEndpointRateLimitDto) {
    return this.service.createConfig(dto);
  }

  @ApiOperation({ summary: 'Update' })
  @ApiOkResponse({ description: 'Success' })
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEndpointRateLimitDto) {
    return this.service.updateConfig(id, dto);
  }

  @ApiOperation({ summary: 'Get defaults' })
  @ApiOkResponse({ description: 'Success' })
  @Get('defaults')
  getDefaults() {
    return this.service.getDefaultConfigs();
  }
}
