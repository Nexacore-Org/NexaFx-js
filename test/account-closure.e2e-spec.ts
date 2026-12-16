import { ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { AccountClosureController } from '../src/users/account-closure.controller';
import { AccountClosureService } from '../src/users/account-closure.service';
import { UserDataExportService } from '../src/users/user-data-export.service';

describe('Account closure (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AccountClosureController],
      providers: [
        { provide: AccountClosureService, useValue: {} },
        { provide: UserDataExportService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (_: ExecutionContext) => {
          throw new UnauthorizedException();
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('rejects an unauthenticated close-account request', () =>
    request(app.getHttpServer()).post('/users/me/close-account').send({}).expect(401));
});
