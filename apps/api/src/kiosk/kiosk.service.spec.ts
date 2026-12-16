import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import type { DatabaseService } from '../database/database.service';
import type { QrTokenService } from '../qr/qr-token.service';
import type { QrBatch } from '../qr/qr-token.types';
import { KioskService, type KioskActor } from './kiosk.service';

type QueryResponse = { rows: unknown[] };
type Route = [RegExp, QueryResponse | QueryResponse[]];

const actor: KioskActor = { userProfileId: 'admin-1', role: 'ADMIN', requestId: 'req-1' };

function sessionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'ks-1',
    status: 'ACTIVE',
    opened_at: new Date('2026-03-01T10:00:00.000Z'),
    closed_at: null,
    kiosk_id: 'k-1',
    code: 'XR-KIOSK-01',
    name: 'Kiosko principal',
    location: 'Laboratorio',
    kiosk_active: true,
    ...overrides,
  };
}

/** Cliente falso: responde según el primer patrón de `routes` que coincida con el SQL; las listas se consumen en orden. */
function buildClient(routes: Route[]): { client: PoolClient; query: jest.Mock } {
  const queues = routes.map(([pattern, response]) => ({
    pattern,
    responses: Array.isArray(response) ? [...response] : [response],
  }));
  const query = jest.fn(async (text: string): Promise<QueryResponse> => {
    const match = queues.find((entry) => entry.pattern.test(text));

    if (!match) {
      return { rows: [] };
    }

    return match.responses.length > 1 ? match.responses.shift()! : match.responses[0]!;
  });

  return { client: { query } as unknown as PoolClient, query };
}

function buildService(client: PoolClient): {
  service: KioskService;
  db: { query: jest.Mock; withTransaction: jest.Mock };
  audit: { record: jest.Mock };
  qr: { generateBatch: jest.Mock };
} {
  const db = {
    query: jest.fn(),
    withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client)),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const qr = { generateBatch: jest.fn() };
  const service = new KioskService(
    db as unknown as DatabaseService,
    audit as unknown as AuditService,
    qr as unknown as QrTokenService,
  );

  return { service, db, audit, qr };
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );

  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).getStatus()).toBe(status);
  expect((error as ApiError).code).toBe(code);
}

describe('KioskService.openSession', () => {
  it('lanza 404 KIOSK_NOT_FOUND si el código no existe', async () => {
    const { client } = buildClient([[/from kiosks where code/, { rows: [] }]]);
    const { service } = buildService(client);

    await expectApiError(service.openSession('NOPE', actor), 404, 'KIOSK_NOT_FOUND');
  });

  it('lanza 403 KIOSK_INACTIVE si el kiosko está desactivado', async () => {
    const { client } = buildClient([
      [/from kiosks where code/, { rows: [{ id: 'k-1', code: 'XR', name: 'n', location: 'l', active: false }] }],
    ]);
    const { service } = buildService(client);

    await expectApiError(service.openSession('XR', actor), 403, 'KIOSK_INACTIVE');
  });

  it('reutiliza la sesión activa, actualiza last_seen_at y audita KIOSK_SESSION_REUSED', async () => {
    const { client, query } = buildClient([
      [/from kiosks where code/, { rows: [{ id: 'k-1', code: 'XR-KIOSK-01', name: 'n', location: 'l', active: true }] }],
      [/session\.kiosk_id = \$1/, { rows: [sessionRow()] }],
    ]);
    const { service, audit } = buildService(client);

    const result = await service.openSession('XR-KIOSK-01', actor);

    expect(result.reused).toBe(true);
    expect(result.session).toEqual({
      id: 'ks-1',
      status: 'ACTIVE',
      openedAt: '2026-03-01T10:00:00.000Z',
      closedAt: null,
      kiosk: { id: 'k-1', code: 'XR-KIOSK-01', name: 'Kiosko principal', location: 'Laboratorio', active: true },
    });
    expect(query).toHaveBeenCalledWith('update kiosks set last_seen_at = now() where id = $1', ['k-1']);
    expect(query.mock.calls.some(([text]) => /insert into kiosk_sessions/.test(text as string))).toBe(false);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'KIOSK_SESSION_REUSED', entityType: 'kiosk_sessions', entityId: 'ks-1' }),
    );
  });

  it('crea una sesión nueva cuando no hay activa y audita KIOSK_SESSION_OPENED', async () => {
    const { client, query } = buildClient([
      [/from kiosks where code/, { rows: [{ id: 'k-1', code: 'XR-KIOSK-01', name: 'n', location: 'l', active: true }] }],
      [/session\.kiosk_id = \$1/, { rows: [] }],
      [/insert into kiosk_sessions/, { rows: [{ id: 'ks-new' }] }],
      [/session\.id = \$1/, { rows: [sessionRow({ id: 'ks-new' })] }],
    ]);
    const { service, audit } = buildService(client);

    const result = await service.openSession('XR-KIOSK-01', actor);

    expect(result.reused).toBe(false);
    expect(result.session.id).toBe('ks-new');
    const insertCall = query.mock.calls.find(([text]) => /insert into kiosk_sessions/.test(text as string));
    expect(insertCall?.[1]).toEqual(['k-1', 'admin-1']);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'KIOSK_SESSION_OPENED',
        actorUserProfileId: 'admin-1',
        actorRole: 'ADMIN',
        requestId: 'req-1',
      }),
    );
  });
});

describe('KioskService.closeSession', () => {
  it('lanza 404 KIOSK_SESSION_NOT_FOUND si no existe', async () => {
    const { client } = buildClient([[/for update of session/, { rows: [] }]]);
    const { service } = buildService(client);

    await expectApiError(service.closeSession('ks-x', actor), 404, 'KIOSK_SESSION_NOT_FOUND');
  });

  it('cierra una sesión activa y la audita', async () => {
    const closed = sessionRow({ status: 'CLOSED', closed_at: new Date('2026-03-01T12:00:00.000Z') });
    const { client, query } = buildClient([
      [/for update of session/, { rows: [sessionRow()] }],
      [/session\.id = \$1$/, { rows: [closed] }],
    ]);
    const { service, audit } = buildService(client);

    const result = await service.closeSession('ks-1', actor);

    expect(result.session.status).toBe('CLOSED');
    expect(result.session.closedAt).toBe('2026-03-01T12:00:00.000Z');
    const updateCall = query.mock.calls.find(([text]) =>
      /update kiosk_sessions set status = 'CLOSED'/.test(text as string),
    );
    expect(updateCall?.[1]).toEqual(['ks-1']);
    expect(audit.record).toHaveBeenCalledWith(client, expect.objectContaining({ action: 'KIOSK_SESSION_CLOSED' }));
  });

  it('no vuelve a actualizar una sesión ya cerrada pero igual audita', async () => {
    const closed = sessionRow({ status: 'CLOSED', closed_at: new Date('2026-03-01T12:00:00.000Z') });
    const { client, query } = buildClient([[/session\.id = \$1/, { rows: [closed] }]]);
    const { service, audit } = buildService(client);

    await service.closeSession('ks-1', actor);

    expect(query.mock.calls.some(([text]) => /update kiosk_sessions/.test(text as string))).toBe(false);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
});

describe('KioskService.createQrBatch', () => {
  const batch: QrBatch = {
    kioskSessionId: 'ks-1',
    kioskCode: 'XR-KIOSK-01',
    serverNow: '2026-03-01T10:00:00.000Z',
    rotateEverySeconds: 15,
    ttlSeconds: 60,
    tokens: [],
  };

  it('lanza 404 si la sesión no existe', async () => {
    const { service, db } = buildService({} as PoolClient);
    db.query.mockResolvedValueOnce({ rows: [] });

    await expectApiError(service.createQrBatch('ks-x'), 404, 'KIOSK_SESSION_NOT_FOUND');
  });

  it('lanza 403 KIOSK_INACTIVE si el kiosko está desactivado', async () => {
    const { service, db } = buildService({} as PoolClient);
    db.query.mockResolvedValueOnce({ rows: [sessionRow({ kiosk_active: false })] });

    await expectApiError(service.createQrBatch('ks-1'), 403, 'KIOSK_INACTIVE');
  });

  it('lanza 400 KIOSK_SESSION_INACTIVE si la sesión no está activa', async () => {
    const { service, db } = buildService({} as PoolClient);
    db.query.mockResolvedValueOnce({ rows: [sessionRow({ status: 'CLOSED' })] });

    await expectApiError(service.createQrBatch('ks-1'), 400, 'KIOSK_SESSION_INACTIVE');
  });

  it('genera el lote con el código del kiosko y los segundos solicitados', async () => {
    const { service, db, qr } = buildService({} as PoolClient);
    db.query.mockResolvedValueOnce({ rows: [sessionRow()] }).mockResolvedValueOnce({ rows: [] });
    qr.generateBatch.mockReturnValue(batch);

    const result = await service.createQrBatch('ks-1', 90);

    expect(result).toBe(batch);
    expect(db.query).toHaveBeenLastCalledWith('update kiosks set last_seen_at = now() where id = $1', ['k-1']);
    expect(qr.generateBatch).toHaveBeenCalledWith({
      kioskCode: 'XR-KIOSK-01',
      kioskSessionId: 'ks-1',
      requestedBatchSeconds: 90,
    });
  });
});
