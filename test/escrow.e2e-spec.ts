import {
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
  CallHandler,
  ValidationPipe,
} from '@nestjs/common';
import { IdempotencyGuard } from '../src/idempotency/idempotency.guard';
import { Test, TestingModule } from '@nestjs/testing';
import { verify } from 'jsonwebtoken';
import * as request from 'supertest';
import { EscrowController } from '../src/modules/escrow/escrow.controller';
import { EscrowService } from '../src/modules/escrow/escrow.service';
import { authHeader } from './helpers/auth';
import { setRequiredTestEnv } from './test-env';
import { IdempotencyInterceptor } from '../src/idempotency/idempotency.interceptor';
import { Server } from 'node:http';

const ESCROW_ID = '11111111-1111-4111-8111-111111111111';

const mockEscrow = {
  id: ESCROW_ID,
  payerId: 'user-a',
  payeeId: 'user-b',
  amount: 100,
  currency: 'USD',
  status: 'HELD',
};

describe('Escrow API (e2e)', () => {
  let app: INestApplication;
  let server: Server;

  const escrowService = {
    listForUser: jest.fn(),
    getById: jest.fn(),
    hold: jest.fn(),
    release: jest.fn(),
    refund: jest.fn(),
  };

  beforeAll(async () => {
    setRequiredTestEnv();

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [EscrowController],
      providers: [
        {
          provide: EscrowService,
          useValue: escrowService,
        },
      ],
    })
      .overrideGuard(IdempotencyGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(IdempotencyInterceptor)
      .useValue({
        intercept: (_context: ExecutionContext, next: CallHandler) =>
          next.handle(),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalGuards({
      canActivate: (context: ExecutionContext) => {
        const req = context.switchToHttp().getRequest<{
          headers: Record<string, string | undefined>;
          user?: { id: string };
        }>();
        const token = String(req.headers.authorization ?? '').replace(
          /^Bearer /,
          '',
        );

        if (!token) {
          throw new UnauthorizedException();
        }

        const payload = verify(token, process.env.JWT_SECRET as string) as {
          sub: string;
          role: string;
        };

        req.user = {
          id: payload.sub,
          sub: payload.sub,
          role: payload.role.toLowerCase(),
        };

        return true;
      },
    });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    await app.init();
    server = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const payer = () => authHeader('USER', { sub: 'user-a' });
  const payee = () => authHeader('USER', { sub: 'user-b' });
  const admin = () => authHeader('ADMIN', { sub: 'admin-a' });

  describe('GET /api/v1/escrow', () => {
    it('returns paginated escrow records', async () => {
      escrowService.listForUser.mockResolvedValue({
        data: [mockEscrow],
        meta: {
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
        },
      });

      const response = await request(server)
        .get('/api/v1/escrow?page=1&limit=20')
        .set('Authorization', payer())
        .expect(200);

      expect(response.body).toMatchObject({
        data: [mockEscrow],
        meta: {
          page: 1,
          limit: 20,
          total: 1,
          totalPages: 1,
        },
      });

      expect(escrowService.listForUser).toHaveBeenCalledWith(
        'user-a',
        expect.objectContaining({
          page: 1,
          limit: 20,
        }),
      );
    });

    it('rejects unauthenticated requests', async () => {
      await request(server).get('/api/v1/escrow').expect(401);
    });

    it('rejects invalid pagination parameters', async () => {
      await request(server)
        .get('/api/v1/escrow?page=0&limit=101')
        .set('Authorization', payer())
        .expect(400);
    });
  });

  describe('GET /api/v1/escrow/:id', () => {
    it('allows the payer to view escrow details', async () => {
      escrowService.getById.mockResolvedValue(mockEscrow);

      const response = await request(server)
        .get(`/api/v1/escrow/${ESCROW_ID}`)
        .set('Authorization', payer())
        .expect(200);

      expect(response.body).toEqual(mockEscrow);
      expect(escrowService.getById).toHaveBeenCalledWith(ESCROW_ID, {
        id: 'user-a',
        role: 'user',
      });
    });

    it('allows the payee to view escrow details', async () => {
      escrowService.getById.mockResolvedValue(mockEscrow);

      await request(server)
        .get(`/api/v1/escrow/${ESCROW_ID}`)
        .set('Authorization', payee())
        .expect(200);

      expect(escrowService.getById).toHaveBeenCalledWith(ESCROW_ID, {
        id: 'user-b',
        role: 'user',
      });
    });

    it('allows an admin to view escrow details', async () => {
      escrowService.getById.mockResolvedValue(mockEscrow);

      await request(server)
        .get(`/api/v1/escrow/${ESCROW_ID}`)
        .set('Authorization', admin())
        .expect(200);

      expect(escrowService.getById).toHaveBeenCalledWith(ESCROW_ID, {
        id: 'admin-a',
        role: 'admin',
      });
    });

    it('rejects invalid escrow UUIDs', async () => {
      await request(server)
        .get('/api/v1/escrow/not-a-uuid')
        .set('Authorization', payer())
        .expect(400);
    });
  });
});
