import { ApiKeyAllowed, ApiKeyScope } from '../modules/api-keys/api-key-scopes';
import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { WalletsService } from './wallets.service';
import { AdjustBalanceDto } from './dto/adjust-balance.dto';
import { ProcessAutoSweepDto } from './dto/process-auto-sweep.dto';
import { SetAutoSweepConfigDto } from './dto/set-auto-sweep-config.dto';
import { UpdateWalletCustomizationDto } from './dto/update-wallet-customization.dto';
import {
  AutoSweepConfigDto,
  AutoSweepResultDto,
  CustomizedWalletDto,
} from './dto/wallet-responses.dto';
import { AdminRoleGuard } from '../common/guards/admin-role.guard';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('wallets')
@ApiBearerAuth('access-token')
@Controller('wallets')
export class WalletsController {
  constructor(
    private readonly walletsService: WalletsService,
    private readonly auditService: AuditService,
  ) {}

  // #1425: 'me' is declared before any param route and always resolves to the
  // caller's own account — never a client-supplied accountId.
  @Get('me')
  @ApiKeyAllowed(ApiKeyScope.READ_BALANCES)
  @ApiOperation({ summary: 'Get balances for the authenticated user' })
  @ApiOkResponse({ description: 'Account balances returned successfully' })
  getBalances(@CurrentUser('sub') userId: string) {
    return this.walletsService.getBalancesForAccount(userId);
  }

  // Direct balance adjustment bypasses transaction/fee/ledger flows, so it is
  // restricted to admins and every use is recorded against the acting admin.
  @Post('adjust-balance')
  @UseGuards(AdminRoleGuard)
  @ApiOperation({ summary: 'Admin: adjust an account balance' })
  async adjustBalance(
    @Body() dto: AdjustBalanceDto,
    @Req() req: { user?: { sub?: string; id?: string } },
  ) {
    const result = await this.walletsService.adjustBalance(
      dto.accountId,
      dto.currency,
      dto.delta,
    );

    await this.auditService.log({
      userId: req.user?.sub ?? req.user?.id,
      action: 'wallet.balance_adjusted',
      entityType: 'wallet',
      entityId: dto.accountId,
      after: {
        accountId: dto.accountId,
        currency: dto.currency,
        delta: dto.delta,
        resultingBalance: result?.balance,
      },
    });

    return result;
  }

  @Post('me/auto-sweep/config')
  @ApiOperation({ summary: 'Configure the cold-storage auto sweep' })
  @ApiCreatedResponse({ type: AutoSweepConfigDto })
  setAutoSweepConfig(
    @CurrentUser('sub') userId: string,
    @Body() body: SetAutoSweepConfigDto,
  ) {
    return this.walletsService.setAutoSweepConfig(userId, body.threshold, body.coldStorageAddress);
  }

  @Post('me/auto-sweep/process')
  @ApiOperation({ summary: 'Sweep anything above the threshold' })
  @ApiCreatedResponse({ type: AutoSweepResultDto })
  processAutoSweep(
    @CurrentUser('sub') userId: string,
    @Body() body: ProcessAutoSweepDto,
  ) {
    return this.walletsService.processAutoSweep(userId, body.currency);
  }

  @Post('me/:currency/customize')
  @ApiOperation({ summary: 'Set a wallet label or colour' })
  @ApiCreatedResponse({ type: CustomizedWalletDto })
  updateCustomization(
    @CurrentUser('sub') userId: string,
    @Param('currency') currency: string,
    @Body() body: UpdateWalletCustomizationDto,
  ) {
    return this.walletsService.updateCustomization(userId, currency, body.label, body.color);
  }

  @Patch('me/:currency/primary')
  @ApiOperation({ summary: 'Mark a wallet as the primary currency for the account' })
  @ApiOkResponse({ description: 'Primary wallet updated successfully' })
  setPrimary(
    @CurrentUser('sub') userId: string,
    @Param('currency') currency: string,
  ) {
    return this.walletsService.setPrimary(userId, currency);
  }
}
