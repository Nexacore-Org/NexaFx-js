import { ApiTags } from '@nestjs/swagger';
import {
  Controller,
  Post,
  Patch,
  Get,
  Body,
  Param,
  Req,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { KycService } from './kyc.service';
import { SubmitKycRequestDto } from './dto/submit-kyc.dto';
import { ReviewKycRequestDto } from './dto/review-kyc.dto';
import { AppealKycRequestDto } from './dto/appeal-kyc.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../auth/enums/role.enum';
import { IpAllowlistGuard } from '../common/guards/ip-allowlist.guard';

interface AuthenticatedRequest {
  user?: {
    sub?: string;
  };
}

@UseGuards(JwtAuthGuard)
@ApiTags('kyc')
@Controller('kyc')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Post('submit')
  @HttpCode(HttpStatus.CREATED)
  async submit(
    @Req() req: AuthenticatedRequest,
    @Body() dto: SubmitKycRequestDto,
  ) {
    // A submission always belongs to the caller; a body-supplied userId is ignored.
    return this.kycService.toView(await this.kycService.submit({ ...dto, userId: req.user?.sub ?? '' }));
  }

  @Post(':id/appeal')
  async appeal(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AppealKycRequestDto,
  ) {
    return this.kycService.toView(await this.kycService.appeal(id, dto.reason, req.user?.sub ?? ''));
  }

  // Admins and compliance officers may review; enforced by the global RolesGuard.
  @Roles(Role.ADMIN, Role.COMPLIANCE)
  @UseGuards(JwtAuthGuard, IpAllowlistGuard)
  @Patch(':id/review')
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewKycRequestDto,
    @CurrentUser('id') reviewerId: string,
  ) {
    // The reviewer is the authenticated admin; a body-supplied identity is not accepted.
    return this.kycService.toView(await this.kycService.review(id, { ...dto, reviewerId }));
  }

  @Get(':userId/expiry-status')
  checkExpiry(
    @Req() req: AuthenticatedRequest,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    if (req.user?.sub !== userId) {
      throw new ForbiddenException(
        'You can only check your own KYC expiry status',
      );
    }
    return this.kycService.checkExpiry(userId);
  }
}
