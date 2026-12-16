import { ArgumentsHost } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { GlobalExceptionFilter } from './global-exception.filter';

function run(code: string) {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ method: 'GET', url: '/x', query: {}, body: {}, headers: {} }),
    }),
  } as unknown as ArgumentsHost;

  new GlobalExceptionFilter().catch(
    new QueryFailedError('SELECT secret', [], Object.assign(new Error('boom'), { code })),
    host,
  );
  return { status: (status.mock.calls[0] as unknown[])[0], body: json.mock.calls[0][0] };
}

describe('GlobalExceptionFilter database errors', () => {
  it.each([
    ['23505', 409],
    ['23503', 409],
    ['22P02', 400],
    ['42601', 500],
  ])('maps %s to %i without leaking SQL', (code, expected) => {
    const { status, body } = run(code);

    expect(status).toBe(expected);
    expect(JSON.stringify(body)).not.toContain('SELECT');
  });
});
