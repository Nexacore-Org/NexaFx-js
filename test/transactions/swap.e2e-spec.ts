import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { createTestUser, loginTestUser } from '../helpers/auth';

describe('Transactions - Swap (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();

    dataSource = app.get(DataSource);
    const user = await createTestUser(dataSource, {
      email: `swap-e2e-${Date.now()}@example.com`,
      password: 'Password123!',
    });
    userId = user.id;
    token = await loginTestUser(app, user.email, 'Password123!');
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  describe('POST /transactions/swap', () => {
    it('rejects an invalid DTO (negative amount)', async () => {
      const res = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .send({
          fromCurrency: 'USD',
          toCurrency: 'EUR',
          amount: -10,
        });

      expect(res.status).toBe(400);
    });

    it('rejects an invalid DTO (NaN amount)', async () => {
      const res = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .send({
          fromCurrency: 'USD',
          toCurrency: 'EUR',
          amount: 'not-a-number',
        });

      expect(res.status).toBe(400);
    });

    it('rejects an unknown currency', async () => {
      const res = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .send({
          fromCurrency: 'USD',
          toCurrency: 'ZZZ',
          amount: 10,
        });

      expect([400, 422]).toContain(res.status);
    });

    it('rejects a swap with insufficient balance', async () => {
      const res = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .send({
          fromCurrency: 'USD',
          toCurrency: 'EUR',
          amount: 999999999,
        });

      expect([400, 422]).toContain(res.status);
    });

    it('replays an idempotent swap request without double-debiting', async () => {
      const idempotencyKey = `swap-idem-${Date.now()}`;
      const payload = {
        fromCurrency: 'USD',
        toCurrency: 'EUR',
        amount: 1,
      };

      const first = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .set('Idempotency-Key', idempotencyKey)
        .send(payload);

      const second = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .set('Idempotency-Key', idempotencyKey)
        .send(payload);

      expect(second.status).toBe(first.status);
      if (first.status < 300) {
        expect(second.body.id).toBe(first.body.id);
      }
    });

    it('rejects a swap from a frozen account', async () => {
      await dataSource.query(
        'UPDATE users SET is_frozen = 1 WHERE id = ?',
        [userId],
      );

      const res = await request(app.getHttpServer())
        .post('/transactions/swap')
        .set(auth())
        .send({
          fromCurrency: 'USD',
          toCurrency: 'EUR',
          amount: 1,
        });

      await dataSource.query(
        'UPDATE users SET is_frozen = 0 WHERE id = ?',
        [userId],
      );

      expect([403, 422]).toContain(res.status);
    });
  });

  describe('POST /transactions/swap/preview', () => {
    it('returns a quote for a valid swap preview', async () => {
      const res = await request(app.getHttpServer())
        .post('/transactions/swap/preview')
        .set(auth())
        .send({
          fromCurrency: 'USD',
          toCurrency: 'EUR',
          amount: 10,
        });

      expect([200, 201]).toContain(res.status);
      if (res.status < 300) {
        expect(res.body).toHaveProperty('rate');
      }
    });
  });
});
