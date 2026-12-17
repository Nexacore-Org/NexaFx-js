import { ValidationPipe } from '@nestjs/common';
import { ConvertIssuerDto } from './convert-issuer.dto';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const check = (value: unknown) =>
  pipe.transform(value, { type: 'body', metatype: ConvertIssuerDto });
const valid = {
  code: 'USDC',
  fromIssuer: `G${'A'.repeat(55)}`,
  toIssuer: `G${'B'.repeat(55)}`,
  amount: 10,
};

describe('ConvertIssuerDto', () => {
  it('accepts a valid body', async () => {
    await expect(check(valid)).resolves.toMatchObject(valid);
  });

  it.each([
    { amount: -1 },
    { amount: '10' },
    { code: 'TOO-LONG-CODE!' },
    { toIssuer: 'x' },
    { extra: 1 },
  ])('rejects %j with a 400', async (change) => {
    await expect(check({ ...valid, ...change })).rejects.toMatchObject({
      status: 400,
    });
  });
});
