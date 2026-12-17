import { Body, Controller, INestApplication, Module, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import * as request from 'supertest';
import { configureApp } from './configure-app';

class EchoDto {
  @IsString()
  name: string;
}

@Controller('echo')
class EchoController {
  @Post()
  echo(@Body() dto: EchoDto) {
    return dto;
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

describe('configureApp', () => {
  let app: INestApplication;
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOWED_ORIGINS;
    const moduleRef = await Test.createTestingModule({ imports: [EchoModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    const config = new ConfigService({
      limits: { json: 100, urlencoded: 100 },
      app: { nodeEnv: 'production', swaggerEnabled: false },
    });
    configureApp(app, config as any);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    process.env = env;
  });

  const post = (body: object) => request(app.getHttpServer()).post('/api/v1/echo').send(body);

  it('serves under the global prefix', () => post({ name: 'a' }).expect(201));

  it('rejects unknown body fields', () => post({ name: 'a', extra: 1 }).expect(400));

  it('does not reflect origins in production without an allow-list', async () => {
    const res = await post({ name: 'a' }).set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('applies the JSON body limit', () => post({ name: 'x'.repeat(200) }).expect(413));
});
