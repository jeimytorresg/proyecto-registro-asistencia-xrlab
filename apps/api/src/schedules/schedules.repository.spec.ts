import { fakeDb } from '../../test/fake-db';
import {
  findScheduleForStudentPeriod,
  insertSchedule,
  listScheduleStatus,
  registerScheduleChange,
} from './schedules.repository';

const DECLARED = new Date('2026-12-01T13:00:00.000Z');
const headerRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'sch-1',
  academic_period_id: 'p-1',
  weekly_minutes: 240,
  declared_at: DECLARED,
  declared_by_user_id: 'u-1',
  change_count: 0,
  last_changed_at: null,
  last_change_reason: null,
  ...overrides,
});
const blocks = [
  { dayOfWeek: 1, startTime: '08:00', endTime: '10:00' },
  { dayOfWeek: 3, startTime: '14:00', endTime: '16:00' },
];

describe('schedules.repository', () => {
  it('devuelve null si el estudiante no declaró horario', async () => {
    const { db, query } = fakeDb();

    await expect(findScheduleForStudentPeriod(db, 'st-1', 'p-1')).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('arma el horario con sus bloques y lo que queda de cambios', async () => {
    const { db, query } = fakeDb([
      [/from student_schedules\s/, { rows: [headerRow({ change_count: 1, last_changed_at: DECLARED })] }],
      [/from student_schedule_blocks/, { rows: [{ ...blocks[0], dayOfWeek: '1' }, blocks[1]] }],
    ]);

    const schedule = await findScheduleForStudentPeriod(db, 'st-1', 'p-1', { forUpdate: true });

    expect(schedule).toEqual({
      id: 'sch-1',
      periodId: 'p-1',
      weeklyMinutes: 240,
      blocks,
      declaredAt: DECLARED.toISOString(),
      declaredByUserId: 'u-1',
      changeCount: 1,
      changesRemaining: 0,
      lastChangedAt: DECLARED.toISOString(),
      lastChangeReason: null,
    });
    expect(query.mock.calls[0]?.[0]).toMatch(/for update/);
  });

  it('crea la cabecera con el total semanal y los bloques en lote', async () => {
    const { db, query } = fakeDb([[/insert into student_schedules/, { rows: [{ id: 'sch-9' }] }]]);

    await expect(
      insertSchedule(db, { studentId: 'st-1', periodId: 'p-1', blocks, declaredByUserId: 'u-1' }),
    ).resolves.toBe('sch-9');
    expect(query.mock.calls[0]?.[1]).toEqual(['st-1', 'p-1', 240, 'u-1']);
    expect(query.mock.calls[1]?.[1]).toEqual(['sch-9', [1, 3], ['08:00', '14:00'], ['10:00', '16:00']]);
  });

  it('el cambio reemplaza los bloques solo si todavía quedaba un cambio', async () => {
    const { db, query } = fakeDb([[/update student_schedules/, { rows: [], rowCount: 1 }]]);

    await expect(
      registerScheduleChange(db, { scheduleId: 'sch-1', blocks, changedByUserId: 'u-2', reason: 'Cambio de turno' }),
    ).resolves.toBe(true);
    expect(query.mock.calls[0]?.[1]).toEqual(['sch-1', 240, 'u-2', 'Cambio de turno', 1]);
    expect(query.mock.calls[1]?.[0]).toMatch(/delete from student_schedule_blocks/);
    expect(query.mock.calls[2]?.[0]).toMatch(/insert into student_schedule_blocks/);
  });

  it('si otro cambio ganó la carrera no toca los bloques', async () => {
    const { db, query } = fakeDb([[/update student_schedules/, { rows: [], rowCount: 0 }]]);

    await expect(
      registerScheduleChange(db, { scheduleId: 'sch-1', blocks, changedByUserId: 'u-2', reason: 'Cambio' }),
    ).resolves.toBe(false);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lista el estado de horarios con filtros y paginación', async () => {
    const { db, query } = fakeDb([
      [/select count/, { rows: [{ total: 2 }] }],
      [
        /order by st.last_name/,
        {
          rows: [
            {
              student_id: 'st-1',
              first_name: 'Ana',
              last_name: 'Pérez',
              email: 'ana@x.test',
              schedule_id: 'sch-1',
              weekly_minutes: 240,
              change_count: 0,
              declared_at: DECLARED,
            },
            {
              student_id: 'st-2',
              first_name: 'Luis',
              last_name: 'Ruiz',
              email: 'luis@x.test',
              schedule_id: null,
              weekly_minutes: null,
              change_count: null,
              declared_at: null,
            },
          ],
        },
      ],
    ]);

    const page = await listScheduleStatus(db, 'p-1', 't-1', {
      missingOnly: true,
      studentEmail: 'a_b',
      limit: 20,
      offset: 40,
    });

    expect(page.total).toBe(2);
    expect(page.rows[0]).toEqual(
      expect.objectContaining({ studentName: 'Ana Pérez', hasSchedule: true, declaredAt: DECLARED.toISOString() }),
    );
    expect(page.rows[1]).toEqual(expect.objectContaining({ hasSchedule: false, declaredAt: null }));
    expect(query.mock.calls[0]?.[1]).toEqual(['p-1', 't-1', '%a\\_b%', true]);
    expect(query.mock.calls[1]?.[1]).toEqual(['p-1', 't-1', '%a\\_b%', true, 20, 40]);
  });

  it('sin filtro de correo pasa null y total 0 si no hay filas', async () => {
    const { db, query } = fakeDb();

    await expect(listScheduleStatus(db, 'p-1', null, { missingOnly: false, limit: 10, offset: 0 })).resolves.toEqual({
      rows: [],
      total: 0,
      limit: 10,
      offset: 0,
    });
    expect(query.mock.calls[0]?.[1]).toEqual(['p-1', null, null, false]);
  });
});
