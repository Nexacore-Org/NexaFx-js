import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  Request,
  ParseUUIDPipe,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { StellarFederationService } from '../services/stellar-federation.service';
import { CreateFederationAddressDto } from '../dto/create-federation-address.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt.guard';
import { Public } from '../../../auth/decorators/public.decorator';
import { RequireFeature } from '../../feature-flags/require-feature.decorator';
import { FeatureFlag } from '../../feature-flags/feature-flags.catalog';

const MAX_QUERY_LENGTH = 255;
const FEDERATION_QUERY_REGEX = /^[^\s*@]+\*[^\s*@]+$/;

@ApiTags('Stellar Federation')
@Controller('federation')
export class FederationController {
  constructor(private readonly federationService: StellarFederationService) {}

  @Get('resolve')
  @Public()
  @ApiOperation({ summary: 'Resolve a Stellar federation address (public)' })
  async resolve(@Query('q') q: string, @Query('type') type?: string) {
    if (typeof q !== 'string' || q.length === 0 || q.length > MAX_QUERY_LENGTH) {
      throw new BadRequestException('Invalid federation query');
    }
    const normalized = q.trim().toLowerCase();
    if (!FEDERATION_QUERY_REGEX.test(normalized)) {
      throw new BadRequestException('Invalid federation query format');
    }
    if (type !== undefined && type !== 'id' && type !== 'forward' && type !== 'txid') {
      throw new BadRequestException('Invalid federation query type');
    }
    const result = await this.federationService.resolveAddress(normalized);
    if (!result) {
      throw new NotFoundException('Federation address not found');
    }
    return {
      stellar_address: result.stellarAddress,
      memo_type: result.memoType || 'text',
      memo: result.memo || '',
    };
  }

  @Post()
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Create a federation address' })
  @RequireFeature(FeatureFlag.BLOCKCHAIN)
  async create(@Body() dto: CreateFederationAddressDto, @Request() req: any) {
    const userId = req.user?.id || req.user?.sub;
    const address = await this.federationService.createAddress(userId, {
      name: dto.name,
      domain: dto.domain,
      stellarAddress: dto.stellarAddress,
      memo: dto.memo,
      memoType: dto.memoType,
    });
    return { success: true, data: address };
  }

  @Get()
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'List federation addresses for current user' })
  async list(@Request() req: any) {
    const userId = req.user?.id || req.user?.sub;
    const addresses = await this.federationService.getAddressesByUser(userId);
    return { success: true, data: addresses };
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Delete a federation address' })
  @RequireFeature(FeatureFlag.BLOCKCHAIN)
  async delete(@Param('id', new ParseUUIDPipe()) id: string, @Request() req: any) {
    const userId = req.user?.id || req.user?.sub;
    await this.federationService.deleteAddress(id, userId);
    return { success: true, message: 'Federation address deleted' };
  }
}
