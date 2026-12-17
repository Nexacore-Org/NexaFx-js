import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { IdempotencyGuard } from '../idempotency/idempotency.guard';
import { IdempotencyInterceptor } from '../idempotency/idempotency.interceptor';
import { IdempotencyService } from '../idempotency/idempotency.service';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';

describe('POST /transactions/transfer', () => {
  let app: INestApplication;
  const service = { transfer: jest.fn().mockResolvedValue({ id: 'tx-1' }) };
  const receiverId = '00000000-0000-4000-8000-000000000002';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        { provide: TransactionsService, useValue: service },
        { provide: EventEmitter2, useValue: { emit: jest.fn(), on: jest.fn() } },
        { provide: IdempotencyService, useValue: {} },
      ],
    })
      .overrideGuard(IdempotencyGuard)
      .useValue({
        canActivate: (context: any) => {
          if (!context.switchToHttp().getRequest().headers['idempotency-key']) {
            throw new BadRequestException('Idempotency-Key header is required');
          }
          return true;
        },
      })
      .overrideInterceptor(IdempotencyInterceptor)
      .useValue({ intercept: (_: unknown, next: any) => next.handle() })
      .compile();
    app = moduleRef.createNestApplication();
    app.use((req: any, _res: unknown, next: () => void) => {
      req.user = { id: 'jwt-user', sub: 'jwt-user' };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(() => app.close());
  beforeEach(() => service.transfer.mockClear());

  const post = (body: object) =>
    request(app.getHttpServer()).post('/transactions/transfer').send(body);

  it('takes senderId from the JWT, not the body', async () => {
    await post({ receiverId, amount: 5, currency: 'USD', senderId: 'victim' })
      .set('Idempotency-Key', 'key-0123456789abcdef')
      .expect(201);
    expect(service.transfer).toHaveBeenCalledWith(
      expect.objectContaining({ senderId: 'jwt-user' }),
    );
  });

  it('requires an Idempotency-Key', async () => {
    await post({ receiverId, amount: 5, currency: 'USD' }).expect(400);
    expect(service.transfer).not.toHaveBeenCalled();
  });

  it('rejects a non-UUID receiverId', async () => {
    await post({ receiverId: 'nope', amount: 5, currency: 'USD' })
      .set('Idempotency-Key', 'key-0123456789abcdef')
      .expect(400);
  });
});
