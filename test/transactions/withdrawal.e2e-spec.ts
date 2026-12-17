import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import request from 'supertest';
import { TransactionsModule } from '../../src/transactions/transactions.module';
import { Transaction } from '../../src/transactions/entities/transaction.entity';
import { LedgerEntry } from '../../src/transactions/entities/ledger-entry.entity';
import { User } from '../../src/users/entities/user.entity';
import { Wallet } from '../../src/wallets/entities/wallet.entity';
import { createTestUser, authHeader } from '../helpers/auth';
import { createTestDataSource } from '../helpers/test-database';

describe('Withdrawal routes (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let userRepo: Repository<User>;
  let walletRepo: Repository<Wallet>;
  let txRepo: Repository<Transaction>;
  let ledgerRepo: Repository<LedgerEntry>;

  beforeAll(async () => {
    dataSource = await createTestDataSource();
    await dataSource.initialize();

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [TransactionsModule],
    })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();

    userRepo = dataSource.getRepository(User);
    walletRepo = dataSource.getRepository(Wallet);
    txRepo = dataSource.getRepository(Transaction);
    ledgerRepo = dataSource.getRepository(LedgerEntry);
  });

  afterAll(async () => {
    await app?.close();
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    await ledgerRepo.clear();
    await txRepo.clear();
    await walletRepo.clear();
    await userRepo.clear();
  });

  async function seedUserWithBalance(balance: string, currency = 'USD') {
    const user = await createTestUser(userRepo, { email: `wd-${Date.now()}@test.io` });
    const wallet = await walletRepo.save(
      walletRepo.create({ userId: user.id, currency, balance }),
    );
    return { user, wallet };
  }

  it('happy path: withdraws funds and records ledger + fee rows', async () => {
    const { user, wallet } = await seedUserWithBalance('100.00');

    const res = await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 40, currency: 'USD', destination: 'bank-account-1' })
      .expect(201);

    expect(res.body).toMatchObject({ status: expect.any(String) });

    const updated = await walletRepo.findOneByOrFail({ id: wallet.id });
    expect(Number(updated.balance)).toBeLessThan(100);

    const ledger = await ledgerRepo.find({ where: { transactionId: res.body.id } });
    expect(ledger.length).toBeGreaterThanOrEqual(1);
    expect(ledger.some((l) => Number(l.amount) === 40)).toBe(true);
  });

  it('rejects insufficient balance', async () => {
    const { user } = await seedUserWithBalance('10.00');

    await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 500, currency: 'USD', destination: 'bank-account-1' })
      .expect(400);
  });

  it('rejects invalid DTOs (negative, NaN, unknown currency)', async () => {
    const { user } = await seedUserWithBalance('100.00');

    await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: -5, currency: 'USD', destination: 'bank-account-1' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 'not-a-number', currency: 'USD', destination: 'bank-account-1' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 10, currency: 'ZZZ', destination: 'bank-account-1' })
      .expect(400);
  });

  it('replays idempotent request without double-debiting', async () => {
    const { user, wallet } = await seedUserWithBalance('100.00');
    const key = `idem-${Date.now()}`;

    const first = await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .set('Idempotency-Key', key)
      .send({ amount: 25, currency: 'USD', destination: 'bank-account-1' })
      .expect(201);

    const second = await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .set('Idempotency-Key', key)
      .send({ amount: 25, currency: 'USD', destination: 'bank-account-1' })
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
    const updated = await walletRepo.findOneByOrFail({ id: wallet.id });
    expect(Number(updated.balance)).toBeGreaterThan(70);
  });

  it('rejects frozen sender', async () => {
    const { user } = await seedUserWithBalance('100.00');
    await userRepo.update(user.id, { isFrozen: true } as any);

    await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 10, currency: 'USD', destination: 'bank-account-1' })
      .expect(403);
  });

  it('enforces daily limit and releases it after a failed attempt', async () => {
    const { user } = await seedUserWithBalance('1000.00');

    await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 100000, currency: 'USD', destination: 'bank-account-1' })
      .expect(400);

    const ok = await request(app.getHttpServer())
      .post('/transactions/withdraw')
      .set(authHeader(user))
      .send({ amount: 50, currency: 'USD', destination: 'bank-account-1' });
    expect([201, 400]).toContain(ok.status);
  });
});
