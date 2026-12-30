import { fakeDb, type FakeResponse } from '../../test/fake-db';
import type { AdminAccessService } from '../admin/admin-access.service';
import type { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import type { DatabaseService } from '../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { describeBlocks, formatHours, SchedulesService } from './schedules.service';

const blocks = [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00' }];
const studentRow = {
  id: 'st-1',
  active: true,
  first_name: 'Ana',
  last_name: 'Pérez',
  email: 'ana@x.test',
  user_profile_id: 'u-st',
};
const headerRow = (changeCount = 0) => ({
  id: 'sch-1',
  academic_period_id: 'p-1',
  weekly_minutes: 120,
  declared_at: new Date('2026-12-01T13:00:00.000Z'),
  declared_by_user_id: 'u-st',
  change_count: changeCount,
  last_changed_at: changeCount > 0 ? new Date('2026-12-02T13:00:00.000Z') : null,
  last_change_reason: changeCount > 0 ? 'Cambio de turno' : null,
});
const SCHEDULE = /from student_schedules\s/;
const BLOCKS: [RegExp, FakeResponse] = [/from student_schedule_blocks/, { rows: blocks }];
const PERIOD: [RegExp, FakeResponse] = [
  /from academic_periods/,
  { rows: [{ id: 'p-1', name: '2026-2', tx_now: null }] },
];
const admin = { role: 'ADMIN', profile: { id: 'u-admin' } } as unknown as AuthenticatedUser;

function build(responses: Array<[RegExp, FakeResponse]>, teacherId: string | null = null) {
  const { db, query } = fakeDb(responses);
  const database = { query, withTransaction: jest.fn((work: (client: unknown) => unknown) => work(db)) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const access = {
    teacherIdFor: jest.fn().mockResolvedValue(teacherId),
    assertTeacherCanAccessStudent: jest.fn().mockResolvedValue(undefined),
  };
  const notifications = {
    notify: jest.fn().mockResolvedValue({ notificationsCreated: 1, emailIds: ['e-1'] }),
    sendNow: jest.fn().mockResolvedValue(undefined),
  };
  const service = new SchedulesService(
    database as unknown as DatabaseService,
    audit as unknown as AuditService,
    access as unknown as AdminAccessService,
    notifications as unknown as NotificationsService,
  );

  return { service, query, audit, access, notifications };
}

describe('SchedulesService', () => {
  describe('home', () => {
    it('pide declarar el horario si hay periodo activo y no lo tiene', async () => {
      const { service } = build([[/from students/, { rows: [studentRow] }], PERIOD]);

      await expect(service.home('u-st')).resolves.toEqual({
        student: { id: 'st-1', firstName: 'Ana', lastName: 'Pérez' },
        activePeriod: { id: 'p-1', name: '2026-2' },
        schedule: null,
        scheduleRequired: true,
        pendingObservation: null,
      });
    });

    it('sin periodo activo no exige horario', async () => {
      const { service } = build([[/from students/, { rows: [studentRow] }]]);

      await expect(service.home('u-st')).resolves.toEqual(
        expect.objectContaining({ activePeriod: null, schedule: null, scheduleRequired: false }),
      );
    });

    it('con horario declarado lo devuelve', async () => {
      const { service } = build([
        [/from students/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [headerRow()] }],
        BLOCKS,
      ]);

      const home = await service.home('u-st');

      expect(home.scheduleRequired).toBe(false);
      expect(home.schedule?.blocks).toEqual(blocks);
    });

    it('devuelve la entrada fuera de horario que sigue sin motivo', async () => {
      const { service, query } = build([
        [/from students/, { rows: [studentRow] }],
        PERIOD,
        [/from attendance_sessions/, { rows: [{ id: 'att-1', entry_at: new Date('2026-12-01T18:00:00.000Z') }] }],
      ]);

      await expect(service.home('u-st')).resolves.toMatchObject({
        pendingObservation: { attendanceSessionId: 'att-1', entryAt: '2026-12-01T18:00:00.000Z' },
      });
      const call = query.mock.calls.find(([text]) => /from attendance_sessions/.test(text as string));
      expect((call as unknown as [string, unknown[]])[1]).toEqual(['st-1']);
    });

    it('rechaza a un estudiante inactivo', async () => {
      const { service } = build([[/from students/, { rows: [{ ...studentRow, active: false }] }]]);

      await expect(service.home('u-st')).rejects.toMatchObject({ code: 'STUDENT_INACTIVE' });
    });
  });

  describe('declareOwn', () => {
    it('guarda el horario, lo audita y lo devuelve', async () => {
      const { service, audit, query } = build([
        [/from students/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [] }],
        [/insert into student_schedules/, { rows: [{ id: 'sch-1' }] }],
        [SCHEDULE, { rows: [headerRow()] }],
        BLOCKS,
      ]);

      const schedule = await service.declareOwn('u-st', { blocks }, 'req-1');

      expect(schedule.id).toBe('sch-1');
      expect(query.mock.calls[0]?.[0]).toMatch(/for update/);
      expect(audit.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'SCHEDULE_DECLARED', actorRole: 'STUDENT', entityId: 'sch-1' }),
      );
    });

    it('no deja declarar dos veces', async () => {
      const { service } = build([
        [/from students/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [headerRow()] }],
        BLOCKS,
      ]);

      await expect(service.declareOwn('u-st', { blocks }, 'req-1')).rejects.toMatchObject({
        code: 'SCHEDULE_ALREADY_DECLARED',
      });
    });

    it('si no quedó guardado responde error', async () => {
      const { service } = build([
        [/from students/, { rows: [studentRow] }],
        PERIOD,
        [/insert into student_schedules/, { rows: [{ id: 'sch-1' }] }],
      ]);

      await expect(service.declareOwn('u-st', { blocks }, 'req-1')).rejects.toMatchObject({
        code: 'SCHEDULE_NOT_SAVED',
      });
    });
  });

  describe('changeByStaff', () => {
    const dto = { blocks, reason: 'Cambio de turno' };

    it('usa el único cambio del ciclo, lo audita con el motivo y avisa al estudiante', async () => {
      const { service, audit, notifications } = build([
        [/from students where id/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [headerRow(0)] }],
        BLOCKS,
        [/update student_schedules/, { rows: [], rowCount: 1 }],
        [SCHEDULE, { rows: [headerRow(1)] }],
        BLOCKS,
      ]);

      const schedule = await service.changeByStaff({ user: admin, requestId: 'req-1' }, 'st-1', dto);

      expect(schedule.changesRemaining).toBe(0);
      expect(audit.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'SCHEDULE_CHANGED', reason: 'Cambio de turno', actorRole: 'ADMIN' }),
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          type: 'SCHEDULE_CHANGED',
          title: 'Tu horario fue cambiado',
          linkPath: '/student',
          dedupeKey: 'schedule:sch-1:change-1',
          recipients: [{ userProfileId: 'u-st', email: 'ana@x.test' }],
        }),
      );
      expect(notifications.sendNow).toHaveBeenCalledWith(['e-1']);
    });

    it('si el estudiante no tenía horario lo crea sin gastar el cambio', async () => {
      const { service, audit, notifications } = build([
        [/from students where id/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [] }],
        [/insert into student_schedules/, { rows: [{ id: 'sch-1' }] }],
        [SCHEDULE, { rows: [headerRow(0)] }],
        BLOCKS,
      ]);

      const schedule = await service.changeByStaff({ user: admin, requestId: 'req-1' }, 'st-1', dto);

      expect(schedule.changesRemaining).toBe(1);
      expect(audit.record).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'SCHEDULE_DECLARED' }),
      );
      expect(notifications.notify).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ title: 'Tu horario fue registrado', dedupeKey: 'schedule:sch-1:created' }),
      );
    });

    it('rechaza un segundo cambio en el ciclo', async () => {
      const { service, notifications } = build([
        [/from students where id/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [headerRow(1)] }],
        BLOCKS,
      ]);

      await expect(service.changeByStaff({ user: admin, requestId: 'req-1' }, 'st-1', dto)).rejects.toMatchObject({
        code: 'SCHEDULE_CHANGE_LIMIT_REACHED',
      });
      expect(notifications.sendNow).not.toHaveBeenCalled();
    });

    it('si otro cambio ganó la carrera responde el mismo 409', async () => {
      const { service } = build([
        [/from students where id/, { rows: [studentRow] }],
        PERIOD,
        [SCHEDULE, { rows: [headerRow(0)] }],
        BLOCKS,
        [/update student_schedules/, { rows: [], rowCount: 0 }],
      ]);

      await expect(service.changeByStaff({ user: admin, requestId: 'req-1' }, 'st-1', dto)).rejects.toMatchObject({
        code: 'SCHEDULE_CHANGE_LIMIT_REACHED',
      });
    });

    it('un docente solo puede cambiar el horario de sus estudiantes', async () => {
      const { service, access } = build([], 't-1');
      access.assertTeacherCanAccessStudent.mockRejectedValue(Object.assign(new Error('x'), { code: 'ROLE_FORBIDDEN' }));
      const teacher = { role: 'TEACHER', profile: { id: 'u-t' } } as unknown as AuthenticatedUser;

      await expect(service.changeByStaff({ user: teacher, requestId: 'r' }, 'st-1', dto)).rejects.toMatchObject({
        code: 'ROLE_FORBIDDEN',
      });
      expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledWith(expect.anything(), 't-1', 'st-1');
    });

    it('responde 404 si el estudiante no existe', async () => {
      const { service } = build([]);

      await expect(service.changeByStaff({ user: admin, requestId: 'r' }, 'st-x', dto)).rejects.toMatchObject({
        code: 'STUDENT_NOT_FOUND',
      });
    });
  });

  it('getForStudent revisa el alcance del docente y devuelve el horario del periodo activo', async () => {
    const { service, access } = build([PERIOD, [SCHEDULE, { rows: [headerRow()] }], BLOCKS], 't-1');

    await expect(service.getForStudent(admin, 'st-1')).resolves.toEqual(expect.objectContaining({ id: 'sch-1' }));
    expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledWith(expect.anything(), 't-1', 'st-1');
  });

  it('listStatus filtra por el docente y el periodo activo', async () => {
    const { service, query } = build([PERIOD, [/select count/, { rows: [{ total: 0 }] }]], 't-1');

    await service.listStatus(admin, { missingOnly: true, studentEmail: '', limit: 50, offset: 0 });

    expect(query.mock.calls[1]?.[1]).toEqual(['p-1', 't-1', null, true]);
  });

  it('formatea horas y bloques para los avisos', () => {
    expect(formatHours(120)).toBe('2 h');
    expect(formatHours(150)).toBe('2 h 30 min');
    expect(describeBlocks(blocks)).toBe('Lunes: 08:00 a 10:00');
  });
});
