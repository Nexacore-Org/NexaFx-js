import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import 'reflect-metadata';

const SRC = join(__dirname, '..', 'src');
const BASELINE = join(__dirname, 'openapi-known-exceptions.json');

const controllers = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((file) => file.endsWith('.controller.ts'))
  .flatMap((file) => Object.values(require(join(SRC, file))))
  .filter(
    (value): value is new (...args: any[]) => unknown =>
      typeof value === 'function' &&
      Reflect.hasMetadata('path', value as object),
  );

/**
 * Existing gaps are listed in openapi-known-exceptions.json; the list may only
 * shrink. Regenerate it with UPDATE_OPENAPI_BASELINE=1.
 */
describe('OpenAPI contract', () => {
  it('has no new undocumented bodies, tags or success responses', async () => {
    const moduleRef = await Test.createTestingModule({ controllers })
      .useMocker(() => ({}))
      .compile();
    const app = moduleRef.createNestApplication();
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    const schemas: Record<string, any> = document.components?.schemas ?? {};
    const isEmpty = (schema: any): boolean => {
      if (!schema) return true;
      if (schema.$ref) return isEmpty(schemas[schema.$ref.split('/').pop()]);
      if (schema.type === 'object') {
        return !Object.keys(schema.properties ?? {}).length;
      }
      return !Object.keys(schema).length;
    };

    const violations: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries<any>(item)) {
        const id = `${method.toUpperCase()} ${path}`;
        const body = operation.requestBody?.content?.['application/json'];
        if (operation.requestBody && body && isEmpty(body.schema)) {
          violations.push(`${id}: empty body schema`);
        }
        if (!operation.tags?.length) violations.push(`${id}: no tag`);
        if (!Object.keys(operation.responses).some((s) => s.startsWith('2'))) {
          violations.push(`${id}: no 2xx response`);
        }
      }
    }
    await app.close();

    if (process.env.UPDATE_OPENAPI_BASELINE === '1') {
      writeFileSync(BASELINE, JSON.stringify(violations.sort(), null, 2) + '\n');
      return;
    }
    const known: string[] = JSON.parse(readFileSync(BASELINE, 'utf8'));
    expect(violations.filter((v) => !known.includes(v))).toEqual([]);
    expect(known.filter((v) => !violations.includes(v))).toEqual([]);
  });
});
