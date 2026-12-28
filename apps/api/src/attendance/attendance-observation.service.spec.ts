import type { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import { fakeDb, type FakeResponse } from '../../test/fake-db';
import type { AuditService } from '../audit/audit.service';
import type { Env } from '../config/env.schema';
import type { DatabaseService } from '../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { AttendanceObservationService, isObservationPending } from './attendance-observation.service';

const MONDAY_0815 = new Date('2026-03-02T13:15:00.000Z');
const MONDAY_1300 = new Date('2026-03-02T18:00:00.000Z');
const TUESDAY_0900 = new Date('2026-03-03T14:00:00.000Z');
const OBSERVATION = 'Vine a terminar el prototipo del visor';

const student = { id: 'st-1', active: true, first_name: 'Ana', last_name: 'Pérez' };
const scheduleRow = {
  id: 'sch-1',
  academic_period_id: 'p-1',
  weekly_minutes: 120,
  declared_at: new Date('2026-02-01T13:00:00.000Z'),
  declared_by_user_id: 'u-st',
  change_count: 0,
  last_changed_at: null,
  last_change_reason: null,
};
const sessionRow = {
  id: 'att-1',
  academic_period_id: 'p-1',
  entry_at: MONDAY_1300,
  entry_within_schedule: false,
  schedule_observation: null,
};

const STUDENT: [RegExp, FakeResponse] = [/from students/, { rows: [student] }];
const SESSION: [RegExp, FakeResponse] = [/from attendance_sessions where/, { rows: [sessionRow] }];
const SCHEDULE: [RegExp, FakeResponse] = [/from student_schedules\s/, { rows: [scheduleRow] }];
const BLOCKS: [RegExp, FakeResponse] = [
  /from student_schedule_blocks/,
  { rows: [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00' }] },
];
const TEACHER: [RegExp, FakeResponse] = [
  /join teachers t on t.id = attendance.teacher_id/,
  {
    rows: [
      {
        teacher_id: 't-1',
        user_profile_id: 'u-t',
        institutional_email: 'docente@xrlab.test',
        first_name: 'Luis',
        last_name: 'Mora',
      },
    ],
  },
];

function build(responses: Array<[RegExp, FakeResponse]>) {
  const { db, query } = fakeDb(responses);
  const client = db as unknown as PoolClient;
  const database = { query, withTransaction: jest.fn((work: (c: PoolClient) => unknown) => work(client)) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = {
    notify: jest.fn().mockResolvedValue({ notificationsCreated: 1, emailIds: ['mail-1'] }),
    sendNow: jest.fn().mockResolvedValue(undefined),
  };
  const config = { get: jest.fn().mockReturnValue('America/Guayaquil') };
  const service = new AttendanceObservationService(
    database as unknown as DatabaseService,
    audit as unknown as AuditService,
    notifications as unknown as NotificationsService,
    config as unknown as ConfigService<Env, true>,
  );

  return { service, client, query, audit, notifications };
}

const updateCall = (query: jest.Mock): unknown[] | undefined =>
  query.mock.calls.find(([text]) => /update attendance_sessions/.test(text as string));

describe('isObservationPending', () => {
  it.each([
    [false, null, true],
    [false, OBSERVATION, false],
    [true, null, false],
    [null, null, false],
  ])('dentro del horario = %s y motivo = %s', (within, observation, expected) => {
    expect(isObservationPending({ entry_within_schedule: within, schedule_observation: observation })).toBe(expected);
  });
});

describe('AttendanceObservationService.evaluate', () => {
  it.each([
    ['dentro del bloque', MONDAY_0815, true],
    ['después del bloque', MONDAY_1300, false],
    ['un día sin horario', TUESDAY_0900, false],
  ])('evalúa una entrada %s', async (_name, at, expected) => {
    const { service, client } = build([SCHEDULE, BLOCKS]);

    await expect(service.evaluate(client, 'st-1', 'p-1', at)).resolves.toBe(expected);
  });

  it('sin horario declarado no evalúa la entrada', async () => {
    const { service, client } = build([]);

    await expect(service.evaluate(client, 'st-1', 'p-1', MONDAY_1300)).resolves.toBeNull();
  });
});

describe('AttendanceObservationService.submit', () => {
  it('guarda el motivo, lo audita, avisa al docente y envía el correo después de confirmar', async () => {
    const { service, query, audit, notifications } = build([STUDENT, SESSION, TEACHER, SCHEDULE, BLOCKS]);

    const result = await service.submit('u-st', 'att-1', OBSERVATION, 'req-1');

    expect(result).toEqual({ attendanceSessionId: 'att-1', teacherNotified: true });
    expect(updateCall(query)?.[1]).toEqual(['att-1', OBSERVATION]);
    expect(audit.record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'ATTENDANCE_SCHEDULE_OBSERVATION',
        actorUserProfileId: 'u-st',
        entityId: 'att-1',
        newData: { observation: OBSERVATION },
      }),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
        recipients: [{ userProfileId: 'u-t', email: 'docente@xrlab.test' }],
        title: 'Ana Pérez entró fuera de su horario',
        dedupeKey: 'schedule-observation:att-1',
        linkPath: '/admin/attendance?scheduleFlag=OUTSIDE',
      }),
    );
    expect(notifications.sendNow).toHaveBeenCalledWith(['mail-1']);
  });

  it('el correo dice cuándo entró, qué horario tenía ese día y el motivo', async () => {
    const { service, notifications } = build([STUDENT, SESSION, TEACHER, SCHEDULE, BLOCKS]);

    await service.submit('u-st', 'att-1', OBSERVATION, 'req-1');

    const { email } = notifications.notify.mock.calls[0]![1] as { email: { subject: string; text: string } };
    expect(email.subject).toBe('XRLAB: Ana Pérez entró fuera de su horario');
    expect(email.text).toContain('Hola Luis:');
    expect(email.text).toContain('lunes 02/03 a las 13:00');
    expect(email.text).toContain('08:00 a 10:00');
    expect(email.text).toContain(OBSERVATION);
  });

  it('si ese día no tenía horario, el correo lo dice', async () => {
    const { service, notifications } = build([
      STUDENT,
      [/from attendance_sessions where/, { rows: [{ ...sessionRow, entry_at: TUESDAY_0900 }] }],
      TEACHER,
      SCHEDULE,
      BLOCKS,
    ]);

    await service.submit('u-st', 'att-1', OBSERVATION, 'req-1');

    const { email } = notifications.notify.mock.calls[0]![1] as { email: { text: string } };
    expect(email.text).toContain('Ese día no tenía horario');
  });

  it('sin docente activo en el registro guarda el motivo y no avisa a nadie', async () => {
    const { service, query, notifications } = build([STUDENT, SESSION, SCHEDULE, BLOCKS]);

    const result = await service.submit('u-st', 'att-1', OBSERVATION, 'req-1');

    expect(result.teacherNotified).toBe(false);
    expect(updateCall(query)).toBeDefined();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(notifications.sendNow).toHaveBeenCalledWith([]);
  });

  it('solo busca el registro entre los del propio estudiante', async () => {
    const { service, query } = build([STUDENT, [/from attendance_sessions/, { rows: [] }]]);

    await expect(service.submit('u-st', 'att-ajeno', OBSERVATION, 'req-1')).rejects.toMatchObject({
      code: 'ATTENDANCE_NOT_FOUND',
    });
    const call = query.mock.calls.find(([text]) => /from attendance_sessions/.test(text as string)) as unknown[];
    expect(call[0]).toMatch(/student_id = \$2/);
    expect((call as [string, unknown[]])[1]).toEqual(['att-ajeno', 'st-1']);
  });

  it.each([
    ['ya tiene motivo', { schedule_observation: 'Ya lo expliqué antes' }, 'OBSERVATION_ALREADY_SUBMITTED'],
    ['entró en su horario', { entry_within_schedule: true }, 'OBSERVATION_NOT_REQUIRED'],
    ['no se evaluó', { entry_within_schedule: null }, 'OBSERVATION_NOT_REQUIRED'],
  ])('rechaza el motivo si %s', async (_name, overrides, code) => {
    const { service, query } = build([
      STUDENT,
      [/from attendance_sessions/, { rows: [{ ...sessionRow, ...overrides }] }],
    ]);

    await expect(service.submit('u-st', 'att-1', OBSERVATION, 'req-1')).rejects.toMatchObject({ code });
    expect(updateCall(query)).toBeUndefined();
  });

  it('rechaza a un estudiante inactivo', async () => {
    const { service } = build([[/from students/, { rows: [{ ...student, active: false }] }]]);

    await expect(service.submit('u-st', 'att-1', OBSERVATION, 'req-1')).rejects.toMatchObject({
      code: 'STUDENT_INACTIVE',
    });
  });
});
