import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import type { DatabaseService } from '../database/database.service';
import type { AdminAccessService } from './admin-access.service';
import { AuditLogsService } from './audit-logs.service';
import type { AdminActor, AuditLogFilters } from './admin.types';

const user = { id: 'u', role: 'TEACHER', profile: { id: 'profile-1' } } as unknown as AuthenticatedUser;
const actor: AdminActor = { userProfileId: 'admin-1', role: 'ADMIN', requestId: 'req-1' };
const baseFilters: AuditLogFilters = { limit: 20, offset: 0 };

const auditRow = {
  id: 'log-1',
  actor_email: 'admin@xrlab.test',
  actor_role: 'ADMIN',
  action: 'PERIOD_ACTIVATED',
  entity_type: 'academic_periods',
  entity_id: 'p-1',
  source: 'API',
  reason: null,
  created_at: new Date('2026-03-01T10:00:00.000Z'),
  request_id: 'req-9',
};

function buildService(teacherId: string | null = null): {
  service: AuditLogsService;
  db: { query: jest.Mock; withTransaction: jest.Mock };
  client: { query: jest.Mock };
  audit: { record: jest.Mock };
} {
  const client = { query: jest.fn() };
  const db = {
    query: jest.fn(async (text: string): Promise<{ rows: unknown[] }> =>
      /count\(\*\)::text/.test(text) ? { rows: [{ total: '7' }] } : { rows: [auditRow] },
    ),
    withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client as unknown as PoolClient)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const access = { teacherIdFor: jest.fn().mockResolvedValue(teacherId), timezone: 'America/Guayaquil' };
  const service = new AuditLogsService(
    db as unknown as DatabaseService,
    audit as unknown as AuditService,
    access as unknown as AdminAccessService,
  );

  return { service, db, client, audit };
}

const pagedCall = (db: { query: jest.Mock }): [string, unknown[]] =>
  db.query.mock.calls.find(([text]) => /order by audit\.created_at/.test(text as string)) as [string, unknown[]];

describe('AuditLogsService.list', () => {
  it('mapea las filas, el total y la paginación', async () => {
    const { service } = buildService();

    const result = await service.list(user, baseFilters);

    expect(result).toEqual({
      rows: [
        {
          id: 'log-1',
          actorEmail: 'admin@xrlab.test',
          actorRole: 'ADMIN',
          action: 'PERIOD_ACTIVATED',
          entityType: 'academic_periods',
          entityId: 'p-1',
          source: 'API',
          reason: null,
          createdAt: '2026-03-01T10:00:00.000Z',
          requestId: 'req-9',
        },
      ],
      total: 7,
      limit: 20,
      offset: 0,
    });
  });

  it('ADMIN sin filtros: sin cláusula where y solo limit/offset', async () => {
    const { service, db } = buildService(null);

    await service.list(user, baseFilters);

    const [sql, params] = pagedCall(db);
    expect(sql).not.toContain('where');
    expect(params).toEqual([20, 0]);
  });

  it('docente: restringe a sus acciones o a asistencias de sus estudiantes (teacherId, perfil)', async () => {
    const { service, db } = buildService('t-9');

    await service.list(user, baseFilters);

    const [sql, params] = pagedCall(db);
    expect(sql).toContain('audit.actor_user_id = $2');
    expect(sql).toContain('attendance.teacher_id = $1');
    expect(params).toEqual(['t-9', 'profile-1', 20, 0]);
  });

  it('aplica filtros de texto escapados y rango de fechas con una sola zona horaria', async () => {
    const { service, db } = buildService();

    await service.list(user, {
      actor: 'a_b',
      action: 'PERIOD',
      entityType: 'academic',
      source: 'API',
      dateFrom: '2026-03-01',
      dateTo: '2026-03-31',
      limit: 10,
      offset: 5,
    });

    const [, params] = pagedCall(db);
    expect(params).toEqual([
      '%a\\_b%',
      '%PERIOD%',
      '%academic%',
      '%API%',
      'America/Guayaquil',
      '2026-03-01',
      '2026-03-31',
      10,
      5,
    ]);
  });

  it('normaliza limit (máx. 100, mín. 1) y offset negativo', async () => {
    const { service } = buildService();

    await expect(service.list(user, { limit: 999, offset: -1 })).resolves.toMatchObject({ limit: 100, offset: 0 });
    await expect(service.list(user, { limit: 0, offset: 0 })).resolves.toMatchObject({ limit: 1 });
  });

  it('total 0 cuando el conteo no devuelve filas', async () => {
    const { service, db } = buildService();
    db.query.mockImplementation(async (text: string) =>
      /count\(\*\)::text/.test(text) ? { rows: [] } : { rows: [] },
    );

    await expect(service.list(user, baseFilters)).resolves.toMatchObject({ total: 0, rows: [] });
  });
});

describe('AuditLogsService.voidIncompleteSessions', () => {
  it('anula las sesiones abiertas de días anteriores usando la zona horaria y audita cada una', async () => {
    const { service, client, audit } = buildService();
    client.query.mockResolvedValueOnce({
      rows: [
        { id: 'att-1', student_id: 'st-1', entry_at: new Date('2026-02-28T10:00:00.000Z') },
        { id: 'att-2', student_id: 'st-2', entry_at: new Date('2026-02-28T11:00:00.000Z') },
      ],
      rowCount: 2,
    });

    const result = await service.voidIncompleteSessions(actor);

    expect(result).toEqual({ voided: 2, ids: ['att-1', 'att-2'] });
    expect(client.query.mock.calls[0]?.[1]).toEqual(['America/Guayaquil']);
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenNthCalledWith(
      1,
      client,
      expect.objectContaining({
        action: 'ATTENDANCE_INCOMPLETE_AUTO_VOIDED',
        entityType: 'attendance_sessions',
        entityId: 'att-1',
        source: 'SYSTEM_JOB',
        actorUserProfileId: 'admin-1',
        requestId: 'req-1',
        newData: {
          id: 'att-1',
          studentId: 'st-1',
          entryAt: '2026-02-28T10:00:00.000Z',
          status: 'INCOMPLETE_AUTO_VOIDED',
        },
      }),
    );
  });

  it('sin sesiones para anular devuelve cero y no audita', async () => {
    const { service, client, audit } = buildService();
    client.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await expect(service.voidIncompleteSessions(actor)).resolves.toEqual({ voided: 0, ids: [] });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('usa 0 cuando rowCount es nulo', async () => {
    const { service, client } = buildService();
    client.query.mockResolvedValueOnce({ rows: [], rowCount: null });

    await expect(service.voidIncompleteSessions(actor)).resolves.toMatchObject({ voided: 0 });
  });
});
