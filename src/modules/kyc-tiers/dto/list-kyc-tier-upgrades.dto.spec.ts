import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListKycTierUpgradesDto } from './list-kyc-tier-upgrades.dto';

describe('ListKycTierUpgradesDto', () => {
  it('accepts a valid payload and rejects an invalid one', async () => {
    await expect(validate(plainToInstance(ListKycTierUpgradesDto, { status: 'pending' }))).resolves.toHaveLength(0);
    await expect(validate(plainToInstance(ListKycTierUpgradesDto, { status: 'other' }))).resolves.not.toHaveLength(0);
  });
});
