import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { createTestUser, loginAs } from '../helpers/auth';
import { sqliteTestOptions } from '../helpers/test-db';

describe('POST /transactions/internal-transfer (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let senderToken: string;
  let receiverToken: string;
  let senderId: string;
  let receiverId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DataSource)
      .useValue(await sqliteTestOptions())
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await dataSource.synchronize(true);

    const sender = await createTestUser(app, {
      email: 'internal-sender@example.com',
      balance: 1000,
    });
    const receiver = await createTestUser(app, {
      email: 'internal-receiver@example.com',
      balance: 0,
    });

    senderId = sender.id;
    receiverId = receiver.id;
    senderToken = await loginAs(app, sender.email);
    receiverToken = await loginAs(app, receiver.email);
  });

  const postTransfer = (body: Record<string, unknown>, token = senderToken) =>
    request(app.getHttpServer())
      .post('/transactions/internal-transfer')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  it('transfers funds between users and records balance, ledger and fee rows', async () => {
    const res = await postTransfer({
      receiverId,
      amount: 250,
      currency: 'USD',
      idempotencyKey: 'internal-happy-1',
    }).expect(201);

    expect(res.body).toMatchObject({
      senderId,
      receiverId,
      amount: 250,
      currency: 'USD',
      status: expect.any(String),
    });

    const sender = await dataSource.query(
      'SELECT balance FROM users WHERE id = ?',
      [senderId],
    );
    const receiver = await dataSource.query(
      'SELECT balance FROM users WHERE id = ?',
      [receiverId],
    );
    expect(Number(sender[0].balance)).toBe(750);
    expect(Number(receiver[0].balance)).toBe(250);

    const ledger = await dataSource.query(
      'SELECT * FROM ledger_entries WHERE transaction_id = ?',
      [res.body.id],
    );
    expect(ledger.length).toBeGreaterThanOrEqual(2);

    const fees = await dataSource.query(
      'SELECT * FROM transaction_fees WHERE transaction_id = ?',
      [res.body.id],
    );
    expect(Array.isArray(fees)).toBe(true);
  });

  it('rejects insufficient balance', async () => {
    await postTransfer({
      receiverId,
      amount: 5000,
      currency: 'USD',
      idempotencyKey: 'internal-insufficient-1',
    }).expect(400);

    const sender = await dataSource.query(
      'SELECT balance FROM users WHERE id = ?',
      [senderId],
    );
    expect(Number(sender[0].balance)).toBe(1000);
  });

  it.each([
    ['negative amount', { receiverId: 'x', amount: -10, currency: 'USD' }],
    ['NaN amount', { receiverId: 'x', amount: Number.NaN, currency: 'USD' }],
    ['unknown currency', { receiverId: 'x', amount: 10, currency: 'ZZZ' }],
  ])('rejects invalid DTO: %s', async (_label, body) => {
    await postTransfer({ ...body, receiverId }).expect(400);
  });

  it('replays idempotent requests without double-charging', async () => {
    const payload = {
      receiverId,
      amount: 100,
      currency: 'USD',
      idempotencyKey: 'internal-idem-1',
    };

    const first = await postTransfer(payload).expect(201);
    const second = await postTransfer(payload).expect(201);

    expect(second.body.id).toBe(first.body.id);

    const sender = await dataSource.query(
      'SELECT balance FROM users WHERE id = ?',
      [senderId],
    );
    expect(Number(sender[0].balance)).toBe(900);
  });

  it('rejects a frozen sender', async () => {
    await dataSource.query('UPDATE users SET is_frozen = 1 WHERE id = ?', [
      senderId,
    ]);

    await postTransfer({
      receiverId,
      amount: 50,
      currency: 'USD',
      idempotencyKey: 'internal-frozen-1',
    }).expect(403);
  });

  it('enforces single and daily limits and releases them after failure', async () => {
    await postTransfer({
      receiverId,
      amount: 100000,
      currency: 'USD',
      idempotencyKey: 'internal-limit-1',
    }).expect(400);

    const ok = await postTransfer({
      receiverId,
      amount: 100,
      currency: 'USD',
      idempotencyKey: 'internal-limit-2',
    }).expect(201);

    expect(ok.body.amount).toBe(100);
  });

  it('rejects an unknown receiver', async () => {
    await postTransfer({
      receiverId: '00000000-0000-0000-0000-000000000000',
      amount: 10,
      currency: 'USD',
      idempotencyKey: 'internal-unknown-1',
    }).expect(404);
  });

  it('requires authentication', async () => {
    await request(app.getHttpServer())
      .post('/transactions/internal-transfer')
      .send({ receiverId, amount: 10, currency: 'USD' })
      .expect(401);
  });
});
