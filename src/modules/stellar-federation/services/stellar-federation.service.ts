import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { FederationAddressEntity } from '../entities/federation-address.entity';
import { isValidStellarAccountId } from '../../../stellar/stellar-address.util';

const MAX_FEDERATION_QUERY_LENGTH = 255;
const FEDERATION_NAME_REGEX = /^[a-z0-9._-]+$/;
const FEDERATION_DOMAIN_REGEX = /^[a-z0-9.-]+\.[a-z]{2,}$/;

@Injectable()
export class StellarFederationService {
  constructor(
    @InjectRepository(FederationAddressEntity)
    private readonly federationRepo: Repository<FederationAddressEntity>,
  ) {}

  private getConfiguredDomains(): string[] {
    const raw = process.env.FEDERATION_DOMAINS || process.env.FEDERATION_DOMAIN || '';
    return raw
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter((d) => d.length > 0);
  }

  private assertAllowedDomain(domain: string): string {
    const normalized = domain.trim().toLowerCase();
    if (!FEDERATION_DOMAIN_REGEX.test(normalized)) {
      throw new BadRequestException('Invalid federation domain');
    }
    const allowed = this.getConfiguredDomains();
    if (allowed.length > 0 && !allowed.includes(normalized)) {
      throw new BadRequestException('Federation domain is not allowed');
    }
    return normalized;
  }

  private validateMemo(memo?: string, memoType?: string): void {
    if (memo === undefined || memo === null || memo === '') {
      return;
    }
    const type = (memoType || 'text').toLowerCase();
    if (type === 'text') {
      if (memo.length > 28) {
        throw new BadRequestException('Memo text must be at most 28 characters');
      }
      return;
    }
    if (type === 'id') {
      if (!/^\d+$/.test(memo) || memo.length > 20) {
        throw new BadRequestException('Memo id must be a numeric value of at most 20 digits');
      }
      return;
    }
    if (type === 'hash') {
      if (!/^[0-9a-fA-F]{64}$/.test(memo)) {
        throw new BadRequestException('Memo hash must be a 64-character hex string');
      }
      return;
    }
    throw new BadRequestException('Unsupported memo type');
  }

  async createAddress(
    userId: string,
    data: { name: string; domain: string; stellarAddress: string; memo?: string; memoType?: string },
  ): Promise<FederationAddressEntity> {
    const name = data.name.trim().toLowerCase();
    if (!name || !FEDERATION_NAME_REGEX.test(name)) {
      throw new BadRequestException('Invalid federation name');
    }

    const domain = this.assertAllowedDomain(data.domain);

    if (!isValidStellarAccountId(data.stellarAddress)) {
      throw new BadRequestException('Invalid Stellar account address');
    }

    this.validateMemo(data.memo, data.memoType);

    const existing = await this.federationRepo.findOne({
      where: { name, domain, isActive: true },
    });

    if (existing) {
      throw new ConflictException('Federation address already exists for this name and domain');
    }

    const address = this.federationRepo.create({
      userId,
      name,
      domain,
      stellarAddress: data.stellarAddress,
      memo: data.memo,
      memoType: data.memoType,
      isActive: true,
    });

    try {
      return await this.federationRepo.save(address);
    } catch (err: any) {
      if (err?.code === '23505' || err?.driverError?.code === '23505') {
        throw new ConflictException('Federation address already exists for this name and domain');
      }
      throw err;
    }
  }

  async resolveAddress(query: string, type?: string): Promise<FederationAddressEntity | null> {
    if (!query || query.length > MAX_FEDERATION_QUERY_LENGTH) {
      throw new BadRequestException('Invalid federation address query');
    }

    // Support user*domain.com format
    const starIndex = query.indexOf('*');
    if (starIndex === -1 || starIndex === 0 || starIndex === query.length - 1) {
      throw new BadRequestException('Invalid federation address format. Expected user*domain.com');
    }

    const name = query.substring(0, starIndex).trim().toLowerCase();
    const domain = query.substring(starIndex + 1).trim().toLowerCase();

    if (!FEDERATION_NAME_REGEX.test(name) || !FEDERATION_DOMAIN_REGEX.test(domain)) {
      throw new BadRequestException('Invalid federation address format. Expected user*domain.com');
    }

    if (type && type !== 'id' && type !== 'forward' && type !== 'txid') {
      throw new BadRequestException('Unsupported federation query type');
    }

    const address = await this.federationRepo.findOne({
      where: { name, domain, isActive: true },
    });

    if (!address) {
      throw new NotFoundException('Federation address not found');
    }

    return address;
  }

  async getAddressesByUser(userId: string): Promise<FederationAddressEntity[]> {
    return this.federationRepo.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
  }

  async deleteAddress(id: string, userId: string): Promise<void> {
    const address = await this.federationRepo.findOne({
      where: { id, userId },
    });

    if (!address) {
      throw new NotFoundException('Federation address not found');
    }

    address.isActive = false;
    await this.federationRepo.save(address);
  }
}
