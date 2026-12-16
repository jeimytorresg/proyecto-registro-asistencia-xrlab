import type { PoolClient } from 'pg';
import { AuditService, type AuditEntry } from './audit.service';

const baseEntry: AuditEntry = {
  actorUserProfileId: 'user-1',
  actorRole: 'ADMIN',
  action: 'STUDENT_CREATED',
  entityType: 'students',
  entityId: 'st-1',
  requestId: 'req-1',
};

function buildClient(): { client: PoolClient; query: jest.Mock } {
  const query = jest.fn().mockResolvedValue({ rows: [] });

  return { client: { query } as unknown as PoolClient, query };
}

describe('AuditService.record', () => {
  it('inserta en audit_logs con los parámetros en el orden esperado', async () => {
    const { client, query } = buildClient();

    await new AuditService().record(client, {
      ...baseEntry,
      oldData: { a: 1 },
      newData: { a: 2 },
      source: 'STUDENT_QR',
      reason: 'corrección',
    });

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toContain('insert into audit_logs');
    expect(query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      'ADMIN',
      'STUDENT_CREATED',
      'students',
      'st-1',
      '{"a":1}',
      '{"a":2}',
      'STUDENT_QR',
      'corrección',
      'req-1',
    ]);
  });

  it('usa el origen API, motivo nulo y datos nulos por defecto', async () => {
    const { client, query } = buildClient();

    await new AuditService().record(client, baseEntry);

    expect(query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      'ADMIN',
      'STUDENT_CREATED',
      'students',
      'st-1',
      null,
      null,
      'API',
      null,
      'req-1',
    ]);
  });

  it('trata null explícito como ausencia de datos y serializa valores falsy como JSON', async () => {
    const { client, query } = buildClient();

    await new AuditService().record(client, { ...baseEntry, oldData: null, newData: 0, reason: null });

    const params = query.mock.calls[0]?.[1] as unknown[];
    expect(params[5]).toBeNull();
    expect(params[6]).toBe('0');
    expect(params[8]).toBeNull();
  });

  it('propaga el error de la base de datos para abortar la transacción del llamador', async () => {
    const { client, query } = buildClient();
    query.mockRejectedValueOnce(new Error('fallo de escritura'));

    await expect(new AuditService().record(client, baseEntry)).rejects.toThrow('fallo de escritura');
  });
});
