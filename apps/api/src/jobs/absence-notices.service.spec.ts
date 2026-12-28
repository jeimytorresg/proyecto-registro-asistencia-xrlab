import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import type { DatabaseService } from '../database/database.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { fakeDb, type FakeResponse } from '../../test/fake-db';
import { ABSENCE_LOOKBACK_DAYS, AbsenceNoticesService, dayLabel } from './absence-notices.service';

interface TeacherRef {
  teacherId: string;
  userProfileId: string | null;
  email: string;
  firstName: string;
}

const teacher: TeacherRef = { teacherId: 't-1', userProfileId: 'u-t1', email: 'docente@xrlab.test', firstName: 'Ana' };

function absence(student: string, day: string, teachers: TeacherRef[] = [teacher]) {
  return {
    student_id: `s-${student}`,
    user_profile_id: `u-${student}`,
    first_name: student,
    last_name: 'Pérez',
    day,
    first_start: '09:00',
    last_end: '14:00',
    teachers,
  };
}

function build(rows: unknown[], admins: unknown[] = [{ id: 'u-admin' }], frequency = 'DAILY') {
  const responses: Array<[RegExp, FakeResponse]> = [
    [/with local as/, { rows }],
    [/from users_profiles/, { rows: admins }],
  ];
  const { db, query } = fakeDb(responses);
  const database = { withTransaction: (work: (client: unknown) => unknown) => work(db) };
  const notify = jest.fn().mockResolvedValue({ notificationsCreated: 1, emailIds: [] });
  const config = {
    get: jest.fn((key: string) => (key === 'ABSENCE_NOTICE_FREQUENCY' ? frequency : 'America/Guayaquil')),
  };
  const service = new AbsenceNoticesService(
    database as unknown as DatabaseService,
    { notify } as unknown as NotificationsService,
    config as unknown as ConfigService<Env, true>,
  );

  return { service, notify, query };
}

describe('AbsenceNoticesService', () => {
  it('consulta la zona horaria configurada y la ventana de días', async () => {
    const { service, query } = build([]);

    await service.run();

    expect(query.mock.calls[0]?.[1]).toEqual(['America/Guayaquil', false, ABSENCE_LOOKBACK_DAYS]);
  });

  it('sin ausencias no avisa a nadie', async () => {
    const { service, notify } = build([]);

    await expect(service.run()).resolves.toEqual({
      absences: 0,
      studentNotices: 0,
      teacherDigests: 0,
      adminDigests: 0,
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it('avisa al estudiante por cada día, al docente con correo y a los admins solo en el panel', async () => {
    const { service, notify } = build([absence('Luis', '2026-12-14'), absence('Mia', '2026-12-14')]);

    const result = await service.run();

    expect(result).toEqual({ absences: 2, studentNotices: 2, teacherDigests: 1, adminDigests: 1 });

    const calls = notify.mock.calls.map(([, input]) => input);
    const students = calls.filter((input) => input.type === 'DAILY_ABSENCE');
    const digests = calls.filter((input) => input.type === 'DAILY_ABSENCE_DIGEST');

    expect(students.map((input) => input.dedupeKey)).toEqual([
      'absence:2026-12-14:s-Luis',
      'absence:2026-12-14:s-Mia',
    ]);
    expect(students[0].recipients).toEqual([{ userProfileId: 'u-Luis', email: null }]);
    expect(students[0].email).toBeUndefined();

    const toTeacher = digests.find((input) => input.recipients[0].email === 'docente@xrlab.test');
    const toAdmins = digests.find((input) => input.recipients[0].userProfileId === 'u-admin');

    expect(toTeacher?.title).toBe('2 estudiantes sin asistencia');
    expect(toTeacher?.body).toContain('Luis Pérez: lunes 14/12 (09:00–14:00)');
    expect(toTeacher?.email).toEqual(
      expect.objectContaining({ template: 'absence-digest', subject: 'XRLAB: 2 estudiantes sin asistencia' }),
    );
    expect(toAdmins?.email).toBeNull();
  });

  it('en modo semanal avisa una vez por estudiante con todos sus días y cuenta estudiantes, no días', async () => {
    const monday = { ...absence('Luis', '2026-12-14'), window_start: '2026-12-14' };
    const wednesday = { ...absence('Luis', '2026-12-16'), window_start: '2026-12-14' };
    const { service, notify, query } = build([monday, wednesday], [{ id: 'u-admin' }], 'WEEKLY');

    const result = await service.run();

    expect(query.mock.calls[0]?.[1]).toEqual(['America/Guayaquil', true, ABSENCE_LOOKBACK_DAYS]);
    expect(result).toEqual({ absences: 2, studentNotices: 1, teacherDigests: 1, adminDigests: 1 });

    const calls = notify.mock.calls.map(([, input]) => input);
    const student = calls.find((input) => input.type === 'DAILY_ABSENCE');
    const digest = calls.find((input) => input.type === 'DAILY_ABSENCE_DIGEST');

    expect(student.dedupeKey).toBe('absence-week:2026-12-14:s-Luis');
    expect(student.title).toBe('No registraste asistencia 2 días la semana pasada');
    expect(digest.title).toBe('1 estudiante sin asistencia la semana pasada');
    expect(digest.body).toContain('de la semana pasada');
  });

  it('un estudiante con dos docentes asignados llega al resumen de cada uno', async () => {
    const second: TeacherRef = { teacherId: 't-2', userProfileId: null, email: 'otro@xrlab.test', firstName: 'Beto' };
    const { service, notify } = build([absence('Luis', '2026-12-14', [teacher, second])], []);

    const result = await service.run();

    expect(result.teacherDigests).toBe(2);
    expect(result.adminDigests).toBe(0);

    const withoutAccount = notify.mock.calls
      .map(([, input]) => input)
      .find((input) => input.recipients[0].email === 'otro@xrlab.test');

    // Un docente sin cuenta recibe solo el correo.
    expect(withoutAccount?.recipients).toEqual([{ userProfileId: null, email: 'otro@xrlab.test' }]);
  });

  it('la clave del resumen cambia con las ausencias que trae, para no repetir ni perder ninguna', async () => {
    const first = build([absence('Luis', '2026-12-14')]);
    const second = build([absence('Luis', '2026-12-14'), absence('Mia', '2026-12-14')]);

    await first.service.run();
    await second.service.run();

    const key = (notify: jest.Mock) =>
      notify.mock.calls
        .map(([, input]) => input)
        .find((input) => input.type === 'DAILY_ABSENCE_DIGEST' && input.dedupeKey.startsWith('absence-digest:teacher'))
        ?.dedupeKey;

    expect(key(first.notify)).not.toBe(key(second.notify));
  });

  it('con muchas ausencias el resumen se recorta', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => absence(`E${index}`, '2026-12-14'));
    const { service, notify } = build(rows);

    await service.run();

    const body = notify.mock.calls
      .map(([, input]) => input)
      .find((input) => input.type === 'DAILY_ABSENCE_DIGEST')?.body;

    expect(body).toContain('… y 5 más.');
  });
});

describe('dayLabel', () => {
  it('muestra el día de la semana y la fecha', () => {
    expect(dayLabel('2026-12-14')).toBe('lunes 14/12');
    expect(dayLabel('2026-12-20')).toBe('domingo 20/12');
  });
});
