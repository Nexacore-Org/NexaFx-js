import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { io } from 'socket.io-client';
import { RatesGateway } from '../src/rates/rates.gateway';

describe('gateway origin allowlist (e2e)', () => {
  let app: INestApplication;
  let url: string;
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'production';
    process.env.ALLOWED_ORIGINS = 'https://app.example.com';
    const moduleRef = await Test.createTestingModule({
      providers: [
        RatesGateway,
        { provide: ConfigService, useValue: { get: () => undefined } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    url = `${await app.getUrl()}/rates`.replace('[::1]', 'localhost');
  });

  afterAll(async () => {
    process.env = env;
    await app?.close();
  });

  const connects = (origin: string) =>
    new Promise<boolean>((resolve) => {
      const socket = io(url, {
        transports: ['websocket'],
        extraHeaders: { origin },
        reconnection: false,
      });
      const done = (ok: boolean) => {
        socket.close();
        resolve(ok);
      };
      socket.on('connect', () => done(true));
      socket.on('connect_error', () => done(false));
    });

  it('accepts an allowed origin', async () => {
    await expect(connects('https://app.example.com')).resolves.toBe(true);
  });

  it('refuses any other origin', async () => {
    await expect(connects('https://evil.example.net')).resolves.toBe(false);
  });
});
