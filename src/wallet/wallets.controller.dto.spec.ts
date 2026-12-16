import { ValidationPipe } from '@nestjs/common';
import { ProcessAutoSweepDto } from './dto/process-auto-sweep.dto';
import { SetAutoSweepConfigDto } from './dto/set-auto-sweep-config.dto';
import { UpdateWalletCustomizationDto } from './dto/update-wallet-customization.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const check = (metatype: any, value: unknown) =>
  pipe.transform(value, { type: 'body', metatype });
const address = `G${'A'.repeat(55)}`;

describe('wallet bodies', () => {
  it('accepts a valid sweep config', async () => {
    await expect(
      check(SetAutoSweepConfigDto, {
        threshold: 5,
        coldStorageAddress: address,
      }),
    ).resolves.toBeDefined();
  });

  it.each([
    [SetAutoSweepConfigDto, { threshold: -1, coldStorageAddress: address }],
    [SetAutoSweepConfigDto, { threshold: '5', coldStorageAddress: address }],
    [SetAutoSweepConfigDto, { threshold: 5, coldStorageAddress: 'nope' }],
    [ProcessAutoSweepDto, { currency: '12' }],
    [ProcessAutoSweepDto, { currency: 'USD', extra: true }],
    [UpdateWalletCustomizationDto, { label: null }],
    [UpdateWalletCustomizationDto, { color: 'red' }],
  ])('rejects %p %j with a 400', async (metatype, body) => {
    await expect(check(metatype, body)).rejects.toMatchObject({ status: 400 });
  });
});
