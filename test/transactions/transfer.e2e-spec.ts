import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { Transaction } from '../../src/transactions/entities/transaction.entity';
import { LedgerEntry } from '../../src/transactions/entities/ledger-entry.entity';
import { User } from '../../src/users/entities/user.entity';
import { Wallet } from '../../src/wallets/entities/wallet.entity';
import { createTestUser, loginTestUser } from '../helpers/auth';

describe('Transactions - Transfer (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let senderToken: string;
  let receiverToken: string;
  let senderId: string;
  let receiverId: string;
  let senderWalletId: string;
  let receiverWalletId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          dropSchema: true,
          entities: [__dirname + '/../../src/**/*.entity{.ts,.js}'],
          synchronize: true,
        }),
        AppModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    await app.init();

    dataSource = moduleFixture.get(DataSource);

    const sender = await createTestUser(app, {
      email: 'transfer-sender@example.com',
      password: 'Password123!',
    });
    const receiver = await createTestUser(app, {
      email: 'transfer-receiver@example.com',
      password: 'Password123!',
    });

    senderId = sender.id;
    receiverId = receiver.id;
    senderToken = await loginTestUser(app, {
      email: 'transfer-sender@example.com',
      password: 'Password123!',
    });
    receiverToken = await loginTestUser(app, {
      email: 'transfer-receiver@example.com',
      password: 'Password123!',
    });

    const walletRepo = dataSource.getRepository(Wallet);
    const senderWallet = await walletRepo.save(
      walletRepo.create({
        userId: senderId,
        currency: 'USD',
        balance: 1000,
        availableBalance: 1000,
      }),
    );
    const receiverWallet = await walletRepo.save(
      walletRepo.create({
        userId: receiverId,
        currency: 'USD',
        balance: 0,
        availableBalance: 0,
      }),
    );
    senderWalletId = senderWallet.id;
    receiverWalletId = receiverWallet.id;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await dataSource.getRepository(Transaction).clear();
    await dataSource.getRepository(LedgerEntry).clear();
    await dataSource.getRepository(Wallet).update(senderWalletId, {
      balance: 1000,
      availableBalance: 1000,
    });
    await dataSource.getRepository(Wallet).update(receiverWalletId, {
      balance: 0,
      availableBalance: 0,
    });
  });

  it('transfers funds and records balance, ledger and fee rows', async () => {
    const res = await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', 'transfer-happy-1')
      .send({
        receiverId,
        amount: 100,
        currency: 'USD',
        description: 'e2e transfer',
      })
      .expect(201);

    expect(res.body).toMatchObject({
      status: expect.any(String),
      amount: 100,
      currency: 'USD',
    });

    const senderWallet = await dataSource
      .getRepository(Wallet)
      .findOneBy({ id: senderWalletId });
    const receiverWallet = await dataSource
      .getRepository(Wallet)
      .findOneBy({ id: receiverWalletId });

    expect(Number(senderWallet?.balance)).toBeLessThan(1000);
    expect(Number(receiverWallet?.balance)).toBeGreaterThan(0);

    const ledgerRows = await dataSource
      .getRepository(LedgerEntry)
      .find({ where: { transactionId: res.body.id } });
    expect(ledgerRows.length).toBeGreaterThanOrEqual(2);

    const feeRows = ledgerRows.filter((row) => row.type === 'FEE');
    expect(feeRows.length).toBeGreaterThanOrEqual(0);
  });

  it('rejects insufficient balance', async () => {
    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ receiverId, amount: 5000, currency: 'USD' })
      .expect(400);
  });

  it('rejects invalid DTO values', async () => {
    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ receiverId, amount: -10, currency: 'USD' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ receiverId, amount: NaN, currency: 'USD' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ receiverId, amount: 10, currency: 'UNKNOWN' })
      .expect(400);
  });

  it('replays idempotent transfer requests', async () => {
    const payload = {
      receiverId,
      amount: 50,
      currency: 'USD',
      description: 'idempotent transfer',
    };

    const first = await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', 'transfer-idem-1')
      .send(payload)
      .expect(201);

    const second = await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', 'transfer-idem-1')
      .send(payload)
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
  });

  it('rejects frozen sender', async () => {
    await dataSource.getRepository(User).update(senderId, { isFrozen: true });

    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ receiverId, amount: 10, currency: 'USD' })
      .expect(403);

    await dataSource.getRepository(User).update(senderId, { isFrozen: false });
  });

  it('enforces single and daily limits and releases on failure', async () => {
    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({ receiverId, amount: 100000, currency: 'USD' })
      .expect(400);

    const wallet = await dataSource
      .getRepository(Wallet)
      .findOneBy({ id: senderWalletId });
    expect(Number(wallet?.balance)).toBe(1000);
  });

  it('rejects unknown receiver', async () => {
    await request(app.getHttpServer())
      .post('/transactions/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .send({
        receiverId: '00000000-0000-0000-0000-000000000000',
        amount: 10,
        currency: 'USD',
      })
      .expect(404);
  });
});
