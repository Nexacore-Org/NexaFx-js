// Tracing must be initialised before any other imports so that auto-instrumentation
// can patch modules (http, typeorm, etc.) before they are first required.
import './tracing';

import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap/configure-app';
import { Configuration } from './config/configuration';
import { RedisIoAdapter } from './gateways/redis-adapter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true, bodyParser: false });
  app.useLogger(app.get(Logger));

  const configService = app.get(ConfigService<Configuration>);

  // Multi-replica WebSocket fan-out through Redis, only when configured (issue #1548).
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    const redisIoAdapter = new RedisIoAdapter(app);
    await redisIoAdapter.connectToRedis(redisUrl);
    app.useWebSocketAdapter(redisIoAdapter);
  }

  const port = configService.get('app', { infer: true })?.port;
  if (!port || isNaN(port)) {
    throw new Error(`Invalid PORT: ${port}`);
  }

  configureApp(app, configService);

  await app.listen(port);
}

void bootstrap();
