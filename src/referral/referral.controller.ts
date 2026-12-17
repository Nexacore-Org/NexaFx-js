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
  Param,
  Body,
  Req,
  HttpCode,
  HttpStatus,
  NotFoundException,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ReferralService } from './referral.service';
import { ApplyReferralDto } from './dto/apply-referral.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { FeatureFlagGuard } from '../modules/feature-flags/feature-flag.guard';
import { RequireFeature } from '../modules/feature-flags/require-feature.decorator';
import { FeatureFlag } from '../modules/feature-flags/feature-flags.catalog';

interface AuthenticatedRequest {
  user?: {
    sub?: string;
  };
}

// Reference usage of @RequireFeature: the whole referral API disappears (404) while FEATURE_REFERRALS is off.
@RequireFeature(FeatureFlag.REFERRALS)
@UseGuards(JwtAuthGuard, FeatureFlagGuard)
@ApiTags('referral')
@ApiBearerAuth('access-token')
@Controller('referrals')
export class ReferralController {
  constructor(private readonly referralService: ReferralService) {}

  @ApiOperation({ summary: 'Generate code' })
  @ApiCreatedResponse({ description: 'Success' })
  @Post('generate')
  @HttpCode(HttpStatus.CREATED)
  generateCode(@Req() req: AuthenticatedRequest) {
    const userId = req.user?.sub ?? '';
    return this.referralService.generateCode(userId);
  }

  @ApiOperation({ summary: 'Get stats' })
  @ApiOkResponse({ description: 'Success' })
  @Get('stats')
  getStats(@Req() req: AuthenticatedRequest) {
    const userId = req.user?.sub ?? '';
    return this.referralService.getStats(userId);
  }

  @ApiOperation({ summary: 'Find all' })
  @ApiOkResponse({ description: 'Success' })
  @Get()
  findAll(@Req() req: AuthenticatedRequest) {
    const userId = req.user?.sub ?? '';
    return this.referralService.findByReferrer(userId);
  }

  @ApiOperation({ summary: 'Apply code' })
  @ApiCreatedResponse({ description: 'Success' })
  @Post('apply')
  @HttpCode(HttpStatus.CREATED)
  applyCode(
    @Req() req: AuthenticatedRequest,
    @Body() body: ApplyReferralDto,
  ) {
    const userId = req.user?.sub ?? '';
    return this.referralService.applyCode(body.code, userId);
  }

  // Qualifying and rewarding credit a real wallet balance, so they are
  // back-office operations rather than something a referrer may trigger.
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  @ApiOperation({ summary: 'Qualify' })
  @ApiCreatedResponse({ description: 'Success' })
  @Post(':id/qualify')
  qualify(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.referralService.qualifyReferral(id, req.user?.sub);
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  @ApiOperation({ summary: 'Reward' })
  @ApiCreatedResponse({ description: 'Success' })
  @Post(':id/reward')
  reward(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.referralService.rewardReferral(id, req.user?.sub);
  }
}
