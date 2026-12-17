import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import { AdminUserViewDto } from './dto/admin-user-view.dto';
import { CacheInterceptor, CacheTTL, CacheKey } from '@nestjs/cache-manager';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
} from '@nestjs/common';
import { Response } from 'express';
import { join, resolve, normalize } from 'path';
import { AdminService } from './admin.service';
import { SpreadService } from '../fx/spread.service';
import { ApprovalService } from '../multi-signature-approval/approval.service';
import { ApprovalActionType } from '../multi-signature-approval/dto/approval.dto';
import { UpdateSpreadDto } from './dto/update-spread.dto';
import { AdminSearchQueryDto } from './dto/admin-search-query.dto';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { IpAllowlistGuard } from '../common/guards/ip-allowlist.guard';
import { UpdateTransactionStatusDto } from './dto/update-transaction-status.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { AdminTransactionsQueryDto } from './dto/admin-transactions-query.dto';
import { CbnReportQueryDto } from './dto/cbn-report-query.dto';
import { ImpersonateUserDto } from './dto/impersonate-user.dto';
import { TransactionStatus } from '../transactions/transaction.entity';
import { ReconciliationService } from '../reconciliation/reconciliation.service';

const adminStatsTtlSeconds = parseInt(
  process.env.CACHE_ADMIN_STATS_TTL_SECONDS || '60',
  10,
);

const KYC_UPLOAD_BASE = resolve(process.cwd(), 'uploads', 'kyc');

function assertSafePathSegment(segment: string, paramName: string): void {
  if (/[/\\]/.test(segment) || segment.includes('..')) {
    throw new BadRequestException(
      `Invalid path segment in ${paramName} � traversal sequences are not permitted`,
    );
  }
}

@ApiTags('admin')
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly approvalService: ApprovalService,
    private readonly spreadService: SpreadService,
    private readonly reconciliationService: ReconciliationService,
  ) {}

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @UseInterceptors(CacheInterceptor)
  @CacheKey('admin-stats')
  @CacheTTL(adminStatsTtlSeconds)
  @Get('stats')
  getStats() {
    return this.adminService.getStats();
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Get('reports/cbn-compliance')
  generateCbnComplianceReport(@Query() query: CbnReportQueryDto) {
    return this.adminService.generateCbnComplianceReport(query.period, query.periodStart);
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Get('search')
  searchPlatform(@Query() query: AdminSearchQueryDto) {
    return this.adminService.searchPlatform(query.q);
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Get('transactions')
  findAllTransactions(@Query() query: AdminTransactionsQueryDto) {
    return this.adminService.findAllTransactions({
      userId: query.userId,
      status: query.status as TransactionStatus | undefined,
      currency: query.currency,
      startDate: query.startDate,
      endDate: query.endDate,
      page: query.page,
      limit: query.limit,
    });
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Get('reconciliation')
  listReconciliationResults(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('accountId') accountId?: string,
  ) {
    return this.reconciliationService.listResults({
      page: page ? parseInt(page, 10) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      accountId,
    });
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Post('reconciliation/run')
  runReconciliationForAccount(@Body('accountId') accountId: string) {
    if (!accountId) {
      throw new BadRequestException('accountId is required');
    }
    return this.reconciliationService.reconcileAccount(accountId);
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Patch('transactions/:id/status')
  overrideTransactionStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransactionStatusDto,
    @CurrentUser('id') adminId: string,
  ) {
    // With dual control on, a single admin can only *request* the change.
    if (this.adminService.isDualControlEnabled()) {
      return this.approvalService.requestAdminApproval(
        ApprovalActionType.OVERRIDE_TRANSACTION_STATUS,
        { transactionId: id, newStatus: dto.status, reason: dto.reason },
        adminId,
      );
    }
    return this.adminService.overrideTransactionStatus(
      id,
      dto.status,
      adminId,
      dto.reason,
    );
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Patch('users/:id/status')
  @ApiOkResponse({ type: AdminUserViewDto })
  updateUserStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
    @CurrentUser('id') adminId: string,
  ) {
    if (this.adminService.isDualControlEnabled()) {
      return this.approvalService.requestAdminApproval(
        ApprovalActionType.UPDATE_USER_STATUS,
        { targetUserId: id, isActive: dto.isActive, reason: dto.reason },
        adminId,
      );
    }
    return this.adminService.updateUserStatus(
      id,
      dto.isActive,
      adminId,
      dto.reason,
    );
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Patch('users/:id/role')
  @ApiOkResponse({ type: AdminUserViewDto })
  updateUserRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRoleDto,
    @CurrentUser('id') adminId: string,
  ) {
    return this.adminService.updateUserRole(
      id,
      dto.role,
      adminId,
      dto.reason,
    );
  }

  /**
   * Start a read-only impersonation session (15 minutes). There is no "end"
   * endpoint: the token's short TTL is the limit, and the session cannot make
   * state-changing requests.
   */
  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Post('users/:id/impersonate')
  impersonateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImpersonateUserDto,
    @CurrentUser('id') adminId: string,
  ) {
    return this.adminService.impersonateUser(id, adminId, dto.reason);
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Get('kyc/:userId/:version/:filename')
  async serveKycFile(
    @Param('userId', ParseUUIDPipe) userId: string,
    @Param('version') version: string,
    @Param('filename') filename: string,
    @CurrentUser('id') adminId: string,
    @Res() res: Response,
  ) {
    assertSafePathSegment(userId, 'userId');
    assertSafePathSegment(version, 'version');
    assertSafePathSegment(filename, 'filename');

    // Record the access before the document is sent: no record means no access.
    await this.adminService.recordKycFileView(adminId, userId, version, filename);

    const filePath = join(KYC_UPLOAD_BASE, userId, version, filename);
    const normalizedPath = normalize(filePath);

    if (!normalizedPath.startsWith(KYC_UPLOAD_BASE + '/')) {
      throw new BadRequestException(
        'Resolved path falls outside the KYC uploads directory',
      );
    }

    res.sendFile(normalizedPath, (err) => {
      if (err) {
        res.status(404).json({ message: 'KYC file not found' });
      }
    });
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Get('spreads')
  getSpreads() {
    return this.spreadService.getSpreads();
  }

  @UseGuards(JwtAuthGuard, AdminRoleGuard, IpAllowlistGuard)
  @Patch('spreads')
  updateSpread(@Body() dto: UpdateSpreadDto, @CurrentUser('id') adminId: string) {
    return this.spreadService.updateSpread(dto.pair, dto.spreadPercentage, adminId, dto.reason);
  }
}
