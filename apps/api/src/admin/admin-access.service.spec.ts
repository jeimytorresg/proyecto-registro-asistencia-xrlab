import type { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ApiError } from '../common/api-error';
import type { Env } from '../config/env.schema';
import type { DatabaseService } from '../database/database.service';
import { AdminAccessService } from './admin-access.service';

function buildUser(role: AuthenticatedUser['role']): AuthenticatedUser {
  return {
    id: 'user-1',
    email: 'u@xrlab.test',
    role,
    profile: {
      id: 'profile-1',
      firebaseUid: 'uid-1',
      email: 'u@xrlab.test',
      role,
      firstName: 'U',
      lastName: 'Test',
      active: true,
      lastLoginAt: null,
    },
  };
}

function buildService(): { service: AdminAccessService; db: { query: jest.Mock }; config: { get: jest.Mock } } {
  const db = { query: jest.fn() };
  const config = { get: jest.fn().mockReturnValue('America/Guayaquil') };
  const service = new AdminAccessService(
    db as unknown as DatabaseService,
    config as unknown as ConfigService<Env, true>,
  );

  return { service, db, config };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
}

describe('AdminAccessService.timezone', () => {
  it('lee APP_TIMEZONE de la configuración', () => {
    const { service, config } = buildService();

    expect(service.timezone).toBe('America/Guayaquil');
    expect(config.get).toHaveBeenCalledWith('APP_TIMEZONE', { infer: true });
  });
});

describe('AdminAccessService.teacherIdFor', () => {
  it('devuelve null para ADMIN sin consultar la base de datos', async () => {
    const { service, db } = buildService();

    await expect(service.teacherIdFor(buildUser('ADMIN'))).resolves.toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });

  it('devuelve el id del docente activo asociado al perfil', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [{ id: 'teacher-7' }] });

    await expect(service.teacherIdFor(buildUser('TEACHER'))).resolves.toBe('teacher-7');
    expect(db.query.mock.calls[0]?.[1]).toEqual(['profile-1']);
  });

  it('lanza 403 ROLE_FORBIDDEN si el docente no tiene perfil activo', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [] });

    const error = await captureError(service.teacherIdFor(buildUser('TEACHER')));

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(403);
    expect((error as ApiError).code).toBe('ROLE_FORBIDDEN');
  });
});

describe('AdminAccessService.assertTeacherCanAccessStudent', () => {
  function buildClient(rows: unknown[]): { client: PoolClient; query: jest.Mock } {
    const query = jest.fn().mockResolvedValue({ rows });

    return { client: { query } as unknown as PoolClient, query };
  }

  it('no consulta nada cuando no hay restricción de docente (ADMIN)', async () => {
    const { service } = buildService();
    const { client, query } = buildClient([]);

    await expect(service.assertTeacherCanAccessStudent(client, null, 'st-1')).resolves.toBeUndefined();
    expect(query).not.toHaveBeenCalled();
  });

  it('permite al docente con asignación activa en el periodo activo', async () => {
    const { service } = buildService();
    const { client, query } = buildClient([{ allowed: true }]);

    await expect(service.assertTeacherCanAccessStudent(client, 'teacher-7', 'st-1')).resolves.toBeUndefined();
    expect(query.mock.calls[0]?.[1]).toEqual(['teacher-7', 'st-1']);
  });

  it('lanza 403 ROLE_FORBIDDEN si el estudiante no está asignado', async () => {
    const { service } = buildService();
    const { client } = buildClient([{ allowed: false }]);

    const error = await captureError(service.assertTeacherCanAccessStudent(client, 'teacher-7', 'st-1'));

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(403);
    expect((error as ApiError).code).toBe('ROLE_FORBIDDEN');
  });

  it('lanza 403 si la consulta no devuelve filas', async () => {
    const { service } = buildService();
    const { client } = buildClient([]);

    const error = await captureError(service.assertTeacherCanAccessStudent(client, 'teacher-7', 'st-1'));

    expect((error as ApiError).code).toBe('ROLE_FORBIDDEN');
  });
});
