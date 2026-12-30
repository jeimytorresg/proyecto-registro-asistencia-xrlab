import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import type { DatabaseService } from '../database/database.service';
import type { AdminAccessService } from './admin-access.service';
import { AdminAttendanceService } from './admin-attendance.service';
import type { AttendanceListFilters } from './admin.types';

const user = { id: 'u', role: 'ADMIN' } as unknown as AuthenticatedUser;
const baseFilters: AttendanceListFilters = { limit: 20, offset: 0 };

const attendanceRow = {
  id: 'att-1',
  student_email: 'est@xrlab.test',
  student_name: 'Est Udiante',
  teacher_email: 'doc@xrlab.test',
  period_name: '2026-I',
  kiosk_code: 'XR-KIOSK-01',
  entry_at: new Date('2026-03-01T10:00:00.000Z'),
  exit_at: new Date('2026-03-01T12:00:00.000Z'),
  duration_minutes: 120,
  status: 'COMPLETED',
  source: 'STUDENT_QR',
  activities: [{ id: 'a-1', description: 'Pruebas' }],
  entry_within_schedule: false,
  schedule_observation: 'Vine a practicar',
};

function buildService(teacherId: string | null = null): {
  service: AdminAttendanceService;
  query: jest.Mock;
} {
  const query = jest.fn(async (text: string): Promise<{ rows: unknown[] }> => {
    if (/count\(\*\)::text as total/.test(text)) return { rows: [{ total: '42' }] };
    if (/order by attendance\.entry_at desc/.test(text)) return { rows: [attendanceRow] };

    return { rows: [{ value: '0' }] };
  });
  const access = {
    teacherIdFor: jest.fn().mockResolvedValue(teacherId),
    timezone: 'America/Guayaquil',
  };
  const service = new AdminAttendanceService(
    { query } as unknown as DatabaseService,
    access as unknown as AdminAccessService,
  );

  return { service, query };
}

const listCalls = (query: jest.Mock): Array<[string, unknown[]]> =>
  query.mock.calls.filter(([text]) => /order by attendance\.entry_at desc/.test(text as string)) as Array<
    [string, unknown[]]
  >;

describe('AdminAttendanceService.list', () => {
  it('mapea las filas, convierte el total a número y devuelve limit y offset', async () => {
    const { service } = buildService();

    const result = await service.list(user, baseFilters);

    expect(result.total).toBe(42);
    expect(result.limit).toBe(20);
    expect(result.offset).toBe(0);
    expect(result.rows[0]).toEqual({
      id: 'att-1',
      studentEmail: 'est@xrlab.test',
      studentName: 'Est Udiante',
      teacherEmail: 'doc@xrlab.test',
      periodName: '2026-I',
      kioskCode: 'XR-KIOSK-01',
      entryAt: '2026-03-01T10:00:00.000Z',
      exitAt: '2026-03-01T12:00:00.000Z',
      durationMinutes: 120,
      status: 'COMPLETED',
      source: 'STUDENT_QR',
      activities: [{ id: 'a-1', description: 'Pruebas' }],
      entryWithinSchedule: false,
      scheduleObservation: 'Vine a practicar',
    });
  });

  it('sin filtros usa el periodo activo y solo añade limit y offset como parámetros', async () => {
    const { service, query } = buildService();

    await service.list(user, baseFilters);

    const [sql, params] = listCalls(query)[0]!;
    expect(sql).toContain('period.is_active = true');
    expect(params).toEqual([20, 0]);
  });

  it('filtra las entradas fuera de horario y las que siguen sin motivo', async () => {
    const { service, query } = buildService();

    await service.list(user, { ...baseFilters, scheduleFlag: 'OUTSIDE' });
    await service.list(user, { ...baseFilters, scheduleFlag: 'PENDING_OBSERVATION' });

    const [outside, pending] = listCalls(query).map(([sql]) => sql);
    expect(outside).toContain('attendance.entry_within_schedule = false');
    expect(outside).not.toContain('attendance.schedule_observation is null');
    expect(pending).toContain('attendance.entry_within_schedule = false');
    expect(pending).toContain('attendance.schedule_observation is null');
  });

  it('limita el límite al máximo por defecto, al mínimo 1 y el offset a 0', async () => {
    const { service } = buildService();

    await expect(service.list(user, { limit: 5000, offset: -3 })).resolves.toMatchObject({ limit: 100, offset: 0 });
    await expect(service.list(user, { limit: 0, offset: 5 })).resolves.toMatchObject({ limit: 1, offset: 5 });
  });

  it('permite un límite mayor cuando se pasa maxLimit (exportación)', async () => {
    const { service } = buildService();

    await expect(service.list(user, { limit: 5000, offset: 0 }, 5000)).resolves.toMatchObject({ limit: 5000 });
  });

  it('un docente filtra por su teacher_id', async () => {
    const { service, query } = buildService('t-9');

    await service.list(user, baseFilters);

    const [sql, params] = listCalls(query)[0]!;
    expect(sql).toContain('attendance.teacher_id =');
    expect(params).toEqual(['t-9', 20, 0]);
  });

  it('aplica periodo, estado, origen, búsqueda escapada y rango de fechas con la zona horaria una sola vez', async () => {
    const { service, query } = buildService('t-9');

    await service.list(user, {
      periodId: 'p-1',
      status: 'COMPLETED',
      source: 'ADMIN_MANUAL',
      studentEmail: '50%_off',
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      limit: 10,
      offset: 20,
    });

    const [sql, params] = listCalls(query)[0]!;
    expect(sql).not.toContain('period.is_active = true');
    expect(params).toEqual([
      'p-1',
      't-9',
      'COMPLETED',
      'ADMIN_MANUAL',
      '%50\\%\\_off%',
      'America/Guayaquil',
      '2026-03-01',
      '2026-03-31',
      10,
      20,
    ]);
  });

  it('el conteo recibe los mismos filtros sin limit ni offset', async () => {
    const { service, query } = buildService();

    await service.list(user, { ...baseFilters, status: 'OPEN' });

    const countCall = query.mock.calls.find(([text]) => /count\(\*\)::text as total/.test(text as string));
    expect(countCall?.[1]).toEqual(['OPEN']);
  });

  it('trata total ausente, hora de salida nula y actividades no arreglo con valores por defecto', async () => {
    const { service, query } = buildService();
    query.mockImplementation(async (text: string) =>
      /count\(\*\)/.test(text)
        ? { rows: [] }
        : { rows: [{ ...attendanceRow, exit_at: null, activities: null }] },
    );

    const result = await service.list(user, baseFilters);

    expect(result.total).toBe(0);
    expect(result.rows[0]?.exitAt).toBeNull();
    expect(result.rows[0]?.activities).toEqual([]);
  });
});

describe('AdminAttendanceService.dashboard', () => {
  it('calcula las métricas, convierte minutos a horas con 2 decimales e incluye las últimas filas', async () => {
    const { service, query } = buildService();
    query.mockImplementation(async (text: string) => {
      if (/count\(\*\)::text as total/.test(text)) return { rows: [{ total: '1' }] };
      if (/order by attendance\.entry_at desc/.test(text)) return { rows: [attendanceRow] };
      if (/sum\(attendance\.duration_minutes\)/.test(text)) return { rows: [{ value: '100' }] };
      if (/status = 'OPEN'/.test(text)) return { rows: [{ value: '3' }] };
      if (/exit_at is not null/.test(text)) return { rows: [{ value: '2' }] };
      if (/INCOMPLETE_AUTO_VOIDED/.test(text)) return { rows: [{ value: '4' }] };

      return { rows: [{ value: '5' }] };
    });

    const result = await service.dashboard(user);

    expect(result).toMatchObject({
      studentsInside: 3,
      entriesToday: 5,
      exitsToday: 2,
      incompleteSessions: 4,
      totalHoursCurrentPeriod: 1.67,
    });
    expect(result.latestRows).toHaveLength(1);
    expect(listCalls(query)[0]?.[1]).toEqual([10, 0]);
  });

  it('ADMIN: solo las métricas por día reciben la zona horaria como $1', async () => {
    const { service, query } = buildService();

    await service.dashboard(user);

    const metricCalls = query.mock.calls.filter(([text]) => /as value/.test(text as string));
    const withTz = metricCalls.filter(([, params]) => (params as unknown[]).length > 0);
    expect(metricCalls).toHaveLength(5);
    expect(withTz).toHaveLength(2);
    withTz.forEach(([text, params]) => {
      expect(params).toEqual(['America/Guayaquil']);
      expect(text).toContain('$1');
    });
  });

  it('docente: todas las métricas filtran por teacher_id y la zona horaria pasa a $2', async () => {
    const { service, query } = buildService('t-9');

    await service.dashboard(user);

    const metricCalls = query.mock.calls.filter(([text]) => /as value/.test(text as string));
    expect(metricCalls).toHaveLength(5);
    metricCalls.forEach(([text, params]) => {
      expect(text).toContain('attendance.teacher_id = $1');
      expect((params as unknown[])[0]).toBe('t-9');
    });
    const withTz = metricCalls.filter(([, params]) => (params as unknown[]).length === 2);
    expect(withTz).toHaveLength(2);
    withTz.forEach(([text, params]) => {
      expect(params).toEqual(['t-9', 'America/Guayaquil']);
      expect(text).toContain('$2');
    });
  });
});
