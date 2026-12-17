import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateEndpointRateLimitDto } from './endpoint-rate-limit.dto';

const valid = {
  endpoint: '/api/v1/auth/login',
  method: 'POST',
  maxRequests: 5,
  windowMs: 60_000,
};

const errorsFor = async (patch: Record<string, unknown>) =>
  (
    await validate(
      plainToInstance(CreateEndpointRateLimitDto, { ...valid, ...patch }),
    )
  ).map((e) => e.property);

describe('CreateEndpointRateLimitDto', () => {
  it('accepts a sane config', async () => {
    expect(await errorsFor({})).toEqual([]);
  });

  it.each([
    ['maxRequests', 0],
    ['maxRequests', -5],
    ['maxRequests', 1.5],
    ['windowMs', 0],
    ['windowMs', -1],
    ['windowMs', 1e12],
    ['endpoint', 'no-slash'],
    ['endpoint', `/${'a'.repeat(300)}`],
  ])('rejects %s = %s', async (property, value) => {
    expect(await errorsFor({ [property]: value })).toEqual([property]);
  });
});
