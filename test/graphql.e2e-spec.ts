import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { GraphQLModule } from '@nestjs/graphql';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import * as request from 'supertest';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';
import { TokenType } from '../src/auth/token-types';
import { TokenVersionGuard } from '../src/auth/token-version.guard';
import { TokenVersionService } from '../src/auth/token-version.service';
import { HttpThrottlerGuard } from '../src/common/guards/http-throttler.guard';
import { UserResolver } from '../src/graphql/user.resolver';
import { UsersService } from '../src/users/users.service';

const secret = 'test-secret';

/** Real guards and resolver over /graphql, without a database. */
describe('GraphQL guards (e2e)', () => {
  let app: INestApplication;
  const jwt = new JwtService();
  const token = (tv: number) =>
    jwt.sign({ sub: 'u1', typ: TokenType.ACCESS, tv }, { secret });

  const me = (bearer?: string) => {
    const req = request(app.getHttpServer())
      .post('/graphql')
      .send({ query: '{ me { id } }' });
    return bearer ? req.set('authorization', `Bearer ${bearer}`) : req;
  };

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot({ throttlers: [{ ttl: 60000, limit: 3 }] }),
        GraphQLModule.forRoot<ApolloDriverConfig>({
          driver: ApolloDriver,
          autoSchemaFile: true,
          path: '/graphql',
          context: ({ req, res }: { req: unknown; res: unknown }) => ({
            req,
            res,
          }),
        }),
      ],
      providers: [
        UserResolver,
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: { get: () => secret } },
        {
          provide: UsersService,
          useValue: {
            findById: () =>
              Promise.resolve({
                id: 'u1',
                email: 'a@b.test',
                isActive: true,
                kycStatus: 'NONE',
              }),
          },
        },
        {
          provide: TokenVersionService,
          useValue: { currentVersion: () => Promise.resolve(2) },
        },
        { provide: APP_GUARD, useClass: HttpThrottlerGuard },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: TokenVersionGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('returns me for a current token', async () => {
    const res = await me(token(2)).expect(200);
    expect(res.body.data.me.id).toBe('u1');
  });

  it('rejects a stale token version', async () => {
    const res = await me(token(1));
    expect(res.body.errors[0].message).toContain('out of date');
  });

  it('rejects an unauthenticated query', async () => {
    const res = await me();
    expect(res.body.errors[0].message).toContain('Missing bearer token');
  });

  it('throttles rapid queries', async () => {
    for (let i = 0; i < 3; i += 1) await me(token(2));
    const res = await me(token(2));
    expect(res.body.errors[0].message).toContain('Too Many Requests');
  });
});
