import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import type { DatabaseService } from '../database/database.service';
import type { AdminAccessService } from './admin-access.service';
import { CatalogsService, toDateOnly } from './catalogs.service';

const user = { id: 'u', role: 'ADMIN' } as unknown as AuthenticatedUser;

function buildService(teacherId: string | null): {
  service: CatalogsService;
  query: jest.Mock;
  access: { teacherIdFor: jest.Mock };
} {
  const query = jest.fn(async (text: string): Promise<{ rows: unknown[] }> => {
    if (/from careers/.test(text)) return { rows: [{ id: 'c-1', name: 'Sistemas', active: true }] };
    if (/from practice_types/.test(text)) return { rows: [{ id: 'pt-1', name: 'Vinculación', active: false }] };
    if (/from academic_periods order/.test(text)) {
      return {
        rows: [
          {
            id: 'p-1',
            name: '2026-I',
            start_date: new Date('2026-03-01T00:00:00.000Z'),
            end_date: new Date('2026-07-31T00:00:00.000Z'),
            is_active: true,
          },
        ],
      };
    }
    if (/from kiosks/.test(text)) {
      return {
        rows: [
          { id: 'k-1', code: 'XR', name: 'K', location: 'L', active: true, last_seen_at: new Date('2026-03-02T08:00:00.000Z') },
          { id: 'k-2', code: 'XR2', name: 'K2', location: 'L2', active: false, last_seen_at: null },
        ],
      };
    }
    if (/from teachers/.test(text)) {
      return {
        rows: [{ id: 't-1', institutional_email: 'doc@xrlab.test', first_name: 'Doc', last_name: 'Ente', active: true }],
      };
    }
    if (/from students/.test(text)) {
      return {
        rows: [
          {
            id: 's-1',
            university_code: 'U001',
            email: 'est@xrlab.test',
            first_name: 'Est',
            last_name: 'Udiante',
            career_id: 'c-1',
            practice_type_id: null,
            active: true,
          },
        ],
      };
    }

    return { rows: [] };
  });
  const access = { teacherIdFor: jest.fn().mockResolvedValue(teacherId) };
  const service = new CatalogsService(
    { query } as unknown as DatabaseService,
    access as unknown as AdminAccessService,
  );

  return { service, query, access };
}

describe('toDateOnly', () => {
  it('devuelve solo la parte de fecha en ISO', () => {
    expect(toDateOnly(new Date('2026-03-01T23:59:59.000Z'))).toBe('2026-03-01');
  });
});

describe('CatalogsService.list', () => {
  it('mapea filas de base de datos a los catálogos del admin', async () => {
    const { service } = buildService(null);

    const result = await service.list(user);

    expect(result.careers).toEqual([{ id: 'c-1', name: 'Sistemas', active: true }]);
    expect(result.practiceTypes).toEqual([{ id: 'pt-1', name: 'Vinculación', active: false }]);
    expect(result.periods).toEqual([
      { id: 'p-1', name: '2026-I', startDate: '2026-03-01', endDate: '2026-07-31', isActive: true },
    ]);
    expect(result.kiosks.map((kiosk) => kiosk.lastSeenAt)).toEqual(['2026-03-02T08:00:00.000Z', null]);
    expect(result.teachers).toEqual([
      { id: 't-1', institutionalEmail: 'doc@xrlab.test', firstName: 'Doc', lastName: 'Ente', active: true },
    ]);
    expect(result.students[0]).toEqual({
      id: 's-1',
      universityCode: 'U001',
      email: 'est@xrlab.test',
      firstName: 'Est',
      lastName: 'Udiante',
      careerId: 'c-1',
      practiceTypeId: null,
      active: true,
    });
  });

  it('un ADMIN consulta todos los docentes y estudiantes sin parámetros', async () => {
    const { service, query } = buildService(null);

    await service.list(user);

    const teacherCall = query.mock.calls.find(([text]) => /from teachers/.test(text as string));
    const studentCall = query.mock.calls.find(([text]) => /from students/.test(text as string));
    expect(teacherCall?.[1]).toBeUndefined();
    expect(studentCall?.[1]).toBeUndefined();
  });

  it('un docente solo consulta su propio registro y sus estudiantes asignados (periodo activo)', async () => {
    const { service, query } = buildService('t-9');

    await service.list(user);

    const teacherCall = query.mock.calls.find(([text]) => /from teachers/.test(text as string));
    const studentCall = query.mock.calls.find(([text]) => /from students/.test(text as string));
    expect(teacherCall?.[1]).toEqual(['t-9']);
    expect(studentCall?.[1]).toEqual(['t-9']);
    expect(studentCall?.[0]).toContain('teacher_student_assignments');
  });
});

describe('CatalogsService.saveItem', () => {
  it('inserta en la tabla indicada con name y el permiso de reactivar', async () => {
    const { service, query } = buildService(null);
    query.mockResolvedValueOnce({ rows: [{ id: 'c-2', name: 'Redes', active: true }] });

    const result = await service.saveItem('careers', 'Redes', true);

    expect(result).toEqual({ id: 'c-2', name: 'Redes', active: true });
    expect(query.mock.calls[0]?.[0]).toContain('insert into careers');
    expect(query.mock.calls[0]?.[1]).toEqual(['Redes', true]);
  });

  it('un docente (sin permiso) no reactiva elementos existentes', async () => {
    const { service, query } = buildService('t-9');
    query.mockResolvedValueOnce({ rows: [{ id: 'pt-2', name: 'Pasantía', active: false }] });

    await service.saveItem('practice_types', 'Pasantía', false);

    expect(query.mock.calls[0]?.[0]).toContain('insert into practice_types');
    expect(query.mock.calls[0]?.[1]).toEqual(['Pasantía', false]);
  });
});
