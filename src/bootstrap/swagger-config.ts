import { DocumentBuilder } from '@nestjs/swagger';

export const GLOBAL_PREFIX = 'api/v1';

/** The one bearer scheme every `@ApiBearerAuth` refers to. */
export const BEARER_SCHEME = 'access-token';

export function buildSwaggerConfig() {
  return new DocumentBuilder()
    .setTitle('NexaFx API')
    .setDescription('NexaFx financial platform REST API')
    .setVersion('1.0')
    .addBearerAuth(undefined, BEARER_SCHEME)
    // Documented paths are relative to the global prefix.
    .addServer(`/${GLOBAL_PREFIX}`)
    .build();
}
