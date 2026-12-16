import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import type { DatabaseService } from '../database/database.service';
import type { AdminActor } from './admin.types';
import { PeriodsService } from './periods.service';

const actor: AdminActor = { userProfileId: 'admin-1', role: 'ADMIN', requestId: 'req-1' };

const periodRow = {
  id: 'p-1',
  name: '2026-I',
  start_date: new Date('2026-03-01T00:00:00.000Z'),
  end_date: new Date('2026-07-31T00:00:00.000Z'),
  is_active: false,
};

function buildService(clientRows: unknown[][] = []): {
  service: PeriodsService;
  db: { query: jest.Mock; withTransaction: jest.Mock };
  client: { query: jest.Mock };
  audit: { record: jest.Mock };
} {
  const client = { query: jest.fn() };
  clientRows.forEach((rows) => client.query.mockResolvedValueOnce({ rows }));
  const db = {
    query: jest.fn(),
    withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client as unknown as PoolClient)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new PeriodsService(db as unknown as DatabaseService, audit as unknown as AuditService);

  return { service, db, client, audit };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
}

describe('PeriodsService.save', () => {
  const input = { name: '2026-I', startDate: '2026-03-01', endDate: '2026-07-31' };

  it('rechaza con 422 si la fecha de fin es anterior a la de inicio, sin tocar la base', async () => {
    const { service, db } = buildService();

    const error = await captureError(service.save({ ...input, endDate: '2026-02-01' }, actor));

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(422);
    expect((error as ApiError).code).toBe('VALIDATION_ERROR');
    expect(db.query).not.toHaveBeenCalled();
  });

  it('crea un periodo inactivo, registrando al creador, y mapea fechas a YYYY-MM-DD', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [periodRow] });

    const result = await service.save(input, actor);

    expect(db.query.mock.calls[0]?.[0]).toContain('insert into academic_periods');
    expect(db.query.mock.calls[0]?.[1]).toEqual(['2026-I', '2026-03-01', '2026-07-31', 'admin-1']);
    expect(result).toEqual({ id: 'p-1', name: '2026-I', startDate: '2026-03-01', endDate: '2026-07-31', isActive: false });
  });

  it('con id actualiza el periodo existente', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [periodRow] });

    await service.save({ ...input, id: 'p-1' }, actor);

    expect(db.query.mock.calls[0]?.[0]).toContain('update academic_periods');
    expect(db.query.mock.calls[0]?.[1]).toEqual(['p-1', '2026-I', '2026-03-01', '2026-07-31']);
  });

  it('acepta un periodo de un solo día (inicio igual a fin)', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [periodRow] });

    await expect(service.save({ ...input, endDate: input.startDate }, actor)).resolves.toBeDefined();
  });

  it('lanza 404 PERIOD_NOT_FOUND si el id a editar no existe', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [] });

    const error = await captureError(service.save({ ...input, id: 'p-x' }, actor));

    expect((error as ApiError).getStatus()).toBe(404);
    expect((error as ApiError).code).toBe('PERIOD_NOT_FOUND');
  });
});

describe('PeriodsService.activate', () => {
  it('desactiva los demás, activa el indicado y audita en la misma transacción', async () => {
    const { service, client, audit } = buildService([[], [{ ...periodRow, is_active: true }]]);

    const result = await service.activate('p-1', actor);

    expect(client.query.mock.calls[0]?.[0]).toContain('set is_active = false');
    expect(client.query.mock.calls[1]?.[1]).toEqual(['p-1']);
    expect(result.isActive).toBe(true);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'ACADEMIC_PERIOD_ACTIVATED',
        entityType: 'academic_periods',
        entityId: 'p-1',
        actorUserProfileId: 'admin-1',
        actorRole: 'ADMIN',
        requestId: 'req-1',
      }),
    );
  });

  it('lanza 404 PERIOD_NOT_FOUND y no audita si el periodo no existe', async () => {
    const { service, audit } = buildService([[], []]);

    const error = await captureError(service.activate('p-x', actor));

    expect((error as ApiError).getStatus()).toBe(404);
    expect((error as ApiError).code).toBe('PERIOD_NOT_FOUND');
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('PeriodsService.close', () => {
  it('cierra el periodo y devuelve su estado', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [{ id: 'p-1', is_active: false }] });

    await expect(service.close('p-1')).resolves.toEqual({ id: 'p-1', isActive: false });
    expect(db.query.mock.calls[0]?.[1]).toEqual(['p-1']);
  });

  it('lanza 404 PERIOD_NOT_FOUND si no existe', async () => {
    const { service, db } = buildService();
    db.query.mockResolvedValueOnce({ rows: [] });

    const error = await captureError(service.close('p-x'));

    expect((error as ApiError).code).toBe('PERIOD_NOT_FOUND');
  });
});
