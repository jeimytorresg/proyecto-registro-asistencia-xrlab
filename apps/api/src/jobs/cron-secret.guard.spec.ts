import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { CronSecretGuard } from './cron-secret.guard';

const SECRET = 's'.repeat(48);

function context(authorization?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        header: (name: string) => (name === 'Authorization' ? authorization : undefined),
      }),
    }),
  } as unknown as ExecutionContext;
}

function guard(secret: string | undefined): CronSecretGuard {
  return new CronSecretGuard({ get: () => secret } as unknown as ConfigService<Env, true>);
}

describe('CronSecretGuard', () => {
  it('responde 503 si CRON_SECRET no está configurada', () => {
    expect(() => guard(undefined).canActivate(context(`Bearer ${SECRET}`))).toThrow(
      expect.objectContaining({ code: 'JOBS_DISABLED' }),
    );
  });

  it.each([
    ['sin header', undefined],
    ['sin Bearer', SECRET],
    ['vacío', 'Bearer '],
    ['incorrecto', `Bearer ${'x'.repeat(48)}`],
    ['de otra longitud', 'Bearer corto'],
  ])('rechaza con 401 un header %s', (_label, header) => {
    expect(() => guard(SECRET).canActivate(context(header))).toThrow(
      expect.objectContaining({ code: 'CRON_UNAUTHORIZED' }),
    );
  });

  it('deja pasar el secreto correcto', () => {
    expect(guard(SECRET).canActivate(context(`Bearer ${SECRET}`))).toBe(true);
  });
});
