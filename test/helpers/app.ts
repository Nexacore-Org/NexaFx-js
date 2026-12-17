import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TestingModule } from '@nestjs/testing';
import { configureApp } from '../../src/bootstrap/configure-app';

/** Boot a testing module through the same HTTP pipeline as production. */
export async function createTestApp(moduleRef: TestingModule): Promise<INestApplication> {
  const app = moduleRef.createNestApplication({ bodyParser: false });
  configureApp(app, app.get(ConfigService, { strict: false }));
  await app.init();
  return app;
}
