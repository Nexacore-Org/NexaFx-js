import { buildRedisOptions, redisRetryStrategy } from './redis.config';

describe('buildRedisOptions', () => {
  it('reads the parts', () => {
    expect(
      buildRedisOptions({ REDIS_HOST: 'r', REDIS_PORT: '6380', REDIS_DB: '2' }),
    ).toMatchObject({ host: 'r', port: 6380, db: 2 });
  });

  it('prefers REDIS_URL and turns on TLS for rediss', () => {
    expect(
      buildRedisOptions({
        REDIS_URL: 'rediss://user:p%40ss@cache:6390/3',
        REDIS_HOST: 'ignored',
      }),
    ).toMatchObject({
      host: 'cache',
      port: 6390,
      username: 'user',
      password: 'p@ss',
      db: 3,
      tls: {},
    });
  });

  it('keeps retrying long after ten attempts', () => {
    for (let attempt = 1; attempt <= 50; attempt += 1) {
      const delay = redisRetryStrategy(attempt);
      expect(delay).toBeGreaterThan(0);
      expect(delay).toBeLessThanOrEqual(30_000);
    }
  });
});
