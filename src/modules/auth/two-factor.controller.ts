import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { OtpService } from '../../otp/otp.service';
import { OtpPurpose } from '../../otp/otp.entity';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UsersService } from '../../users/users.service';
import { AuditService } from '../../audit/audit.service';
import { RequireFeature } from '../feature-flags/require-feature.decorator';
import { FeatureFlag } from '../feature-flags/feature-flags.catalog';
import { VerifyTwoFactorDto } from './dto/two-factor.dto';

/** 2FA setup/verification disappears (404) whenever FEATURE_TWO_FA is off. */
@ApiTags('auth')
@ApiBearerAuth('access-token')
@ApiTooManyRequestsResponse({ description: 'Rate limit exceeded' })
@Controller('auth/2fa')
@UseGuards(JwtAuthGuard)
@RequireFeature(FeatureFlag.TWO_FA)
export class TwoFactorController {
  constructor(
    private readonly otp: OtpService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  @Post('setup')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: "Email a verification code to the caller's own address" })
  @ApiOkResponse({ description: 'Code sent' })
  async setup(@CurrentUser('sub') userId: string) {
    const user = await this.users.findById(userId);
    await this.otp.generate(userId, OtpPurpose.TWO_FA, user.email);
    return { message: 'Two-factor verification code sent' };
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Confirm the code and enrol the account in two-factor login' })
  @ApiOkResponse({ description: '{ valid: boolean }' })
  async verify(@CurrentUser('sub') userId: string, @Body() dto: VerifyTwoFactorDto) {
    const valid = await this.otp.verify(userId, dto.code, OtpPurpose.TWO_FA);
    if (valid) {
      await this.users.update(userId, { require2fa: true });
      await this.audit.log({
        userId,
        action: 'auth.2fa.enabled',
        entityType: 'user',
        entityId: userId,
      });
    }
    return { valid };
  }
}
