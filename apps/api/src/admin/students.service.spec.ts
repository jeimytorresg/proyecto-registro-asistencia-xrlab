import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ApiError } from '../common/api-error';
import type { DatabaseService } from '../database/database.service';
import type { AccountsService } from './accounts.service';
import type { AdminAccessService } from './admin-access.service';
import type { SaveStudentDto } from './admin.schemas';
import type { AdminActor } from './admin.types';
import { StudentsService } from './students.service';

const adminActor: AdminActor = { userProfileId: 'admin-1', role: 'ADMIN', requestId: 'req-1' };
const teacherActor: AdminActor = { userProfileId: 'teacher-profile', role: 'TEACHER', requestId: 'req-2' };
const user = { id: 'u-1', role: 'ADMIN', profile: { id: 'admin-1' } } as unknown as AuthenticatedUser;

const input = {
  universityCode: 'U2026001',
  email: 'ana@xrlab.test',
  firstName: 'Ana',
  lastName: 'Pérez',
} as SaveStudentDto;

const studentRow = {
  id: 'st-1',
  university_code: 'U2026001',
  email: 'ana@xrlab.test',
  first_name: 'Ana',
  last_name: 'Pérez',
  career_id: null,
  practice_type_id: null,
  active: true,
};

type QueryResult = { rows: unknown[]; rowCount?: number };

function buildService(clientResults: QueryResult[] = [], teacherId: string | null = null) {
  const client = { query: jest.fn() };
  clientResults.forEach((result) => client.query.mockResolvedValueOnce(result));
  client.query.mockResolvedValue({ rows: [], rowCount: 0 });

  const db = {
    withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client as unknown as PoolClient)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const access = {
    teacherIdFor: jest.fn().mockResolvedValue(teacherId),
    assertTeacherCanAccessStudent: jest.fn().mockResolvedValue(undefined),
  };
  const accounts = {
    ensureAccount: jest.fn().mockResolvedValue({ email: 'ana@xrlab.test', firstAccessPending: true }),
    resetRecordAccess: jest.fn().mockResolvedValue({ email: 'ana@xrlab.test', firstAccessPending: true }),
  };
  const service = new StudentsService(
    db as unknown as DatabaseService,
    audit as unknown as AuditService,
    access as unknown as AdminAccessService,
    accounts as unknown as AccountsService,
  );

  return { service, db, client, audit, access, accounts };
}

const sqlOf = (client: { query: jest.Mock }, index: number): string => String((client.query.mock.calls[index] as unknown[])[0]);

describe('StudentsService.save', () => {
  it('como ADMIN crea al estudiante, asegura la cuenta y audita STUDENT_CREATED', async () => {
    // 1 correo libre, 2 upsert perfil, 3 insert estudiante
    const { service, client, audit, accounts } = buildService([
      { rows: [] },
      { rows: [{ id: 'profile-9' }] },
      { rows: [studentRow] },
    ]);

    const result = await service.save(user, input, adminActor);

    expect(result).toEqual({
      id: 'st-1',
      universityCode: 'U2026001',
      email: 'ana@xrlab.test',
      firstName: 'Ana',
      lastName: 'Pérez',
      careerId: null,
      practiceTypeId: null,
      active: true,
      firstAccessPending: true,
    });
    expect(sqlOf(client, 2)).toContain('insert into students');
    expect(accounts.ensureAccount).toHaveBeenCalledWith(client, { profileId: 'profile-9', role: 'STUDENT' });
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'STUDENT_CREATED', entityType: 'students', entityId: 'st-1', requestId: 'req-1' }),
    );
    // Sin docente no se asigna a ningún periodo.
    expect(client.query).toHaveBeenCalledTimes(3);
  });

  it('con id en el cuerpo actualiza y audita STUDENT_UPDATED', async () => {
    const { service, client, audit } = buildService([{ rows: [] }, { rows: [{ id: 'profile-9' }] }, { rows: [studentRow] }]);

    await service.save(user, { ...input, id: 'st-1' }, adminActor);

    expect(sqlOf(client, 2)).toContain('update students');
    expect((client.query.mock.calls[2] as unknown[][])[1]?.[0]).toBe('st-1');
    expect(audit.record).toHaveBeenCalledWith(client, expect.objectContaining({ action: 'STUDENT_UPDATED' }));
  });

  it('rechaza con 404 si el estudiante a actualizar no existe', async () => {
    const { service, audit } = buildService([{ rows: [] }, { rows: [{ id: 'profile-9' }] }, { rows: [] }]);

    await expect(service.save(user, { ...input, id: 'st-x' }, adminActor)).rejects.toMatchObject({ code: 'STUDENT_NOT_FOUND' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('rechaza con 409 EMAIL_IN_USE si el correo pertenece a un perfil con otro rol, sin escribir', async () => {
    const { service, client, accounts } = buildService([{ rows: [{ role: 'ADMIN' }] }]);

    const error = await service.save(user, input, adminActor).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(409);
    expect((error as ApiError).code).toBe('EMAIL_IN_USE');
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(accounts.ensureAccount).not.toHaveBeenCalled();
  });

  it('acepta un correo que ya es de un perfil STUDENT', async () => {
    const { service } = buildService([{ rows: [{ role: 'STUDENT' }] }, { rows: [{ id: 'p' }] }, { rows: [studentRow] }]);

    await expect(service.save(user, input, adminActor)).resolves.toMatchObject({ id: 'st-1' });
  });

  describe('como docente', () => {
    const teacherUser = { id: 'u-2', role: 'TEACHER', profile: { id: 'teacher-profile' } } as unknown as AuthenticatedUser;

    it('si el código/correo ya existe verifica que sea un estudiante suyo y lo actualiza', async () => {
      // 1 correo libre, 2 búsqueda existente, 3 choque de correo (ninguno), 4 upsert perfil, 5 update, 6 asignación
      const { service, client, access } = buildService(
        [{ rows: [] }, { rows: [{ id: 'st-1' }] }, { rows: [], rowCount: 0 }, { rows: [{ id: 'p-1' }] }, { rows: [studentRow] }],
        'teacher-1',
      );

      await service.save(teacherUser, input, teacherActor);

      expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledWith(client, 'teacher-1', 'st-1');
      expect(sqlOf(client, 4)).toContain('update students');
    });

    it('si el estudiante no es suyo, propaga el 403 y no escribe', async () => {
      const { service, client, access } = buildService([{ rows: [] }, { rows: [{ id: 'st-1' }] }], 'teacher-1');
      access.assertTeacherCanAccessStudent.mockRejectedValue(new ApiError(403, 'ROLE_FORBIDDEN', 'no asignado'));

      await expect(service.save(teacherUser, input, teacherActor)).rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
      expect(client.query).toHaveBeenCalledTimes(2);
    });

    it('rechaza con 409 si el correo pertenece a otro estudiante', async () => {
      // existente sin coincidencia, pero el correo ya es de otro estudiante
      const { service } = buildService([{ rows: [] }, { rows: [] }, { rows: [{ '?column?': 1 }], rowCount: 1 }], 'teacher-1');

      await expect(service.save(teacherUser, input, teacherActor)).rejects.toMatchObject({
        code: 'EMAIL_IN_USE',
        message: 'El correo ya pertenece a otro estudiante.',
      });
    });

    it('un estudiante nuevo se crea y se asigna al periodo activo del docente', async () => {
      // 1 correo libre, 2 sin existente, 3 sin choque, 4 upsert perfil, 5 insert, 6 asignación
      const { service, client } = buildService(
        [{ rows: [] }, { rows: [] }, { rows: [], rowCount: 0 }, { rows: [{ id: 'p-1' }] }, { rows: [studentRow] }],
        'teacher-1',
      );

      await service.save(teacherUser, input, teacherActor);

      expect(sqlOf(client, 4)).toContain('insert into students');
      expect(sqlOf(client, 5)).toContain('teacher_student_assignments');
      expect(client.query.mock.calls[5]).toEqual([expect.any(String), ['teacher-1', 'st-1']]);
    });

    it('si el cuerpo trae id no busca por código y usa ese id', async () => {
      const { service, client, access } = buildService(
        [{ rows: [] }, { rows: [], rowCount: 0 }, { rows: [{ id: 'p-1' }] }, { rows: [studentRow] }],
        'teacher-1',
      );

      await service.save(teacherUser, { ...input, id: 'st-1' }, teacherActor);

      expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledWith(client, 'teacher-1', 'st-1');
      expect(sqlOf(client, 1)).toContain('profile.email = $1');
    });
  });

  it('un ADMIN con teacherId en el cuerpo asigna al estudiante a ese docente', async () => {
    const { service, client } = buildService([{ rows: [] }, { rows: [{ id: 'p-1' }] }, { rows: [studentRow] }]);

    await service.save(user, { ...input, teacherId: 'teacher-7' }, adminActor);

    expect(client.query.mock.calls[3]).toEqual([expect.stringContaining('teacher_student_assignments'), ['teacher-7', 'st-1']]);
  });
});

describe('StudentsService.deactivate', () => {
  it('desactiva, verifica el alcance y audita STUDENT_DEACTIVATED', async () => {
    const { service, client, audit, access } = buildService([{ rows: [{ id: 'st-1', active: false }] }]);

    await expect(service.deactivate(user, 'st-1', adminActor)).resolves.toEqual({ id: 'st-1', active: false });

    expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledWith(client, null, 'st-1');
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'STUDENT_DEACTIVATED', entityId: 'st-1', newData: { id: 'st-1', active: false } }),
    );
  });

  it('rechaza con 404 si no existe y no audita', async () => {
    const { service, audit } = buildService([{ rows: [] }]);

    await expect(service.deactivate(user, 'st-x', adminActor)).rejects.toMatchObject({ code: 'STUDENT_NOT_FOUND' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('si el docente no tiene acceso al estudiante no modifica nada', async () => {
    const { service, client, access } = buildService([], 'teacher-1');
    access.assertTeacherCanAccessStudent.mockRejectedValue(new ApiError(403, 'ROLE_FORBIDDEN', 'no asignado'));

    await expect(service.deactivate(user, 'st-1', teacherActor)).rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe('StudentsService.resetAccess', () => {
  it('un docente recibe 403 ROLE_FORBIDDEN sin tocar la base', async () => {
    const { service, db, accounts } = buildService();

    await expect(service.resetAccess('st-1', teacherActor)).rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect(db.withTransaction).not.toHaveBeenCalled();
    expect(accounts.resetRecordAccess).not.toHaveBeenCalled();
  });

  it('un ADMIN restablece sobre la tabla students y audita ACCESS_RESET con el correo', async () => {
    const { service, client, audit, accounts } = buildService();

    await expect(service.resetAccess('st-1', adminActor)).resolves.toEqual({ email: 'ana@xrlab.test', firstAccessPending: true });

    expect(accounts.resetRecordAccess).toHaveBeenCalledWith(client, 'students', 'st-1');
    expect(audit.record).toHaveBeenCalledWith(client, {
      actorUserProfileId: 'admin-1',
      actorRole: 'ADMIN',
      action: 'ACCESS_RESET',
      entityType: 'students',
      entityId: 'st-1',
      newData: { email: 'ana@xrlab.test' },
      requestId: 'req-1',
    });
  });

  it('si el restablecimiento falla no audita', async () => {
    const { service, audit, accounts } = buildService();
    accounts.resetRecordAccess.mockRejectedValue(new ApiError(409, 'INACTIVE', 'desactivado'));

    await expect(service.resetAccess('st-1', adminActor)).rejects.toMatchObject({ code: 'INACTIVE' });
    expect(audit.record).not.toHaveBeenCalled();
  });
});
