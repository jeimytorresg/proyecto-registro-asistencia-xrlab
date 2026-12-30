import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import type { DatabaseService } from '../database/database.service';
import { ApiError } from '../common/api-error';
import type { AccountsService } from './accounts.service';
import type { SaveTeacherDto } from './admin.schemas';
import type { AdminActor } from './admin.types';
import { TeachersService } from './teachers.service';

const adminActor: AdminActor = { userProfileId: 'admin-1', role: 'ADMIN', requestId: 'req-1' };
const teacherActor: AdminActor = { userProfileId: 'teacher-profile', role: 'TEACHER', requestId: 'req-2' };

const input = { institutionalEmail: 'doc@xrlab.test', firstName: 'Luis', lastName: 'Gómez' } as SaveTeacherDto;

const teacherRow = {
  id: 't-1',
  institutional_email: 'doc@xrlab.test',
  first_name: 'Luis',
  last_name: 'Gómez',
  active: true,
};

function buildService(clientRows: unknown[][] = []) {
  const client = { query: jest.fn() };
  clientRows.forEach((rows) => client.query.mockResolvedValueOnce({ rows }));
  client.query.mockResolvedValue({ rows: [] });

  const db = {
    withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client as unknown as PoolClient)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const accounts = {
    ensureAccount: jest.fn().mockResolvedValue({ email: 'doc@xrlab.test', firstAccessPending: false }),
    retireTeacherAccount: jest.fn().mockResolvedValue(undefined),
    resetRecordAccess: jest.fn().mockResolvedValue({ email: 'doc@xrlab.test', firstAccessPending: true }),
  };
  const service = new TeachersService(
    db as unknown as DatabaseService,
    audit as unknown as AuditService,
    accounts as unknown as AccountsService,
  );

  return { service, db, client, audit, accounts };
}

const sqlOf = (client: { query: jest.Mock }, index: number): string => String((client.query.mock.calls[index] as unknown[])[0]);

describe('TeachersService.save', () => {
  it('sin id crea al docente, asegura su cuenta TEACHER y audita TEACHER_CREATED', async () => {
    const { service, client, audit, accounts } = buildService([[{ id: 'profile-5' }], [teacherRow]]);

    await expect(service.save(input, adminActor)).resolves.toEqual({
      id: 't-1',
      institutionalEmail: 'doc@xrlab.test',
      firstName: 'Luis',
      lastName: 'Gómez',
      active: true,
      firstAccessPending: false,
    });

    expect(sqlOf(client, 1)).toContain('insert into teachers');
    expect(accounts.ensureAccount).toHaveBeenCalledWith(client, { profileId: 'profile-5', role: 'TEACHER' });
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'TEACHER_CREATED', entityType: 'teachers', entityId: 't-1', requestId: 'req-1' }),
    );
  });

  it('con id actualiza y audita TEACHER_UPDATED', async () => {
    const { service, client, audit, accounts } = buildService([
      [{ id: 'profile-5' }],
      [{ user_profile_id: 'profile-5' }],
      [teacherRow],
    ]);

    await service.save({ ...input, id: 't-1', active: false }, adminActor);

    expect(sqlOf(client, 2)).toContain('update teachers');
    expect((client.query.mock.calls[2] as unknown[][])[1]).toEqual(['t-1', 'profile-5', 'doc@xrlab.test', 'Luis', 'Gómez', false]);
    expect(audit.record).toHaveBeenCalledWith(client, expect.objectContaining({ action: 'TEACHER_UPDATED' }));
    expect(accounts.retireTeacherAccount).not.toHaveBeenCalled();
  });

  it('si se corrige el correo, cierra la cuenta del correo anterior en la misma transacción', async () => {
    const { service, client, accounts } = buildService([
      [{ id: 'profile-nuevo' }],
      [{ user_profile_id: 'profile-viejo' }],
      [teacherRow],
    ]);

    await service.save({ ...input, id: 't-1' }, adminActor);

    expect(accounts.retireTeacherAccount).toHaveBeenCalledWith(client, 'profile-viejo');
  });

  it('el estado activo por defecto es true', async () => {
    const { service, client } = buildService([[{ id: 'profile-5' }], [teacherRow]]);

    await service.save(input, adminActor);

    expect((client.query.mock.calls[0] as unknown[][])[1]).toEqual(['doc@xrlab.test', 'Luis', 'Gómez', true]);
  });

  it('rechaza con 404 si el docente a actualizar no existe y no audita', async () => {
    const { service, audit } = buildService([[{ id: 'profile-5' }], []]);

    await expect(service.save({ ...input, id: 't-x' }, adminActor)).rejects.toMatchObject({ code: 'TEACHER_NOT_FOUND' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('si la cuenta tiene otro rol propaga el 409 y no audita', async () => {
    const { service, audit, accounts } = buildService([[{ id: 'profile-5' }], [teacherRow]]);
    accounts.ensureAccount.mockRejectedValue(new ApiError(409, 'EMAIL_IN_USE', 'otro rol'));

    await expect(service.save(input, adminActor)).rejects.toMatchObject({ code: 'EMAIL_IN_USE' });
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('TeachersService.deactivate', () => {
  it('desactiva y audita TEACHER_DEACTIVATED', async () => {
    const { service, client, audit } = buildService([[{ id: 't-1', active: false }]]);

    await expect(service.deactivate('t-1', adminActor)).resolves.toEqual({ id: 't-1', active: false });
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'TEACHER_DEACTIVATED', entityId: 't-1', newData: { id: 't-1', active: false } }),
    );
  });

  it('rechaza con 404 si no existe', async () => {
    const { service, audit } = buildService([[]]);

    await expect(service.deactivate('t-x', adminActor)).rejects.toMatchObject({ code: 'TEACHER_NOT_FOUND' });
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('TeachersService.resetAccess', () => {
  it('un actor que no es ADMIN recibe 403 ROLE_FORBIDDEN sin tocar la base', async () => {
    const { service, db, accounts } = buildService();

    await expect(service.resetAccess('t-1', teacherActor)).rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect(db.withTransaction).not.toHaveBeenCalled();
    expect(accounts.resetRecordAccess).not.toHaveBeenCalled();
  });

  it('un ADMIN restablece sobre la tabla teachers y audita ACCESS_RESET con el correo', async () => {
    const { service, client, audit, accounts } = buildService();

    await expect(service.resetAccess('t-1', adminActor)).resolves.toEqual({ email: 'doc@xrlab.test', firstAccessPending: true });

    expect(accounts.resetRecordAccess).toHaveBeenCalledWith(client, 'teachers', 't-1');
    expect(audit.record).toHaveBeenCalledWith(client, {
      actorUserProfileId: 'admin-1',
      actorRole: 'ADMIN',
      action: 'ACCESS_RESET',
      entityType: 'teachers',
      entityId: 't-1',
      newData: { email: 'doc@xrlab.test' },
      requestId: 'req-1',
    });
  });

  it('si el restablecimiento falla no audita', async () => {
    const { service, audit, accounts } = buildService();
    accounts.resetRecordAccess.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'no existe'));

    await expect(service.resetAccess('t-1', adminActor)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(audit.record).not.toHaveBeenCalled();
  });
});
