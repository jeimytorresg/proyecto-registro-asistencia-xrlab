import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import type { DatabaseService } from '../database/database.service';
import type { DeviceErrorDto } from './device-errors.schemas';
import { DEVICE_ERRORS_PER_HOUR, DeviceErrorsService } from './device-errors.service';

type QueryResponse = { rows: unknown[]; rowCount?: number };

function buildService(responses: Array<[RegExp, QueryResponse]>): { service: DeviceErrorsService; query: jest.Mock } {
  const query = jest.fn(async (text: string): Promise<QueryResponse> => {
    const match = responses.find(([pattern]) => pattern.test(text));

    return match ? match[1] : { rows: [] };
  });
  const config = { get: jest.fn().mockReturnValue('America/Guayaquil') };
  const service = new DeviceErrorsService(
    { query } as unknown as DatabaseService,
    config as unknown as ConfigService<Env, true>,
  );

  return { service, query };
}

const report: DeviceErrorDto = {
  context: 'CAMERA_START',
  errorName: 'NotAllowedError',
  occurredAt: '2026-12-02T15:00:00.000-05:00',
  client: {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Version/17.5 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    secureContext: true,
    standalone: false,
    hasMediaDevices: true,
    hasBarcodeDetector: false,
    inAppBrowser: false,
  },
};

const createdAt = new Date('2026-12-02T20:00:00.000Z');

const listRow = {
  id: 'e-1',
  email: 'ana@xrlab.test',
  first_name: 'Ana',
  last_name: null,
  context: 'CAMERA_START',
  error_name: 'NotAllowedError',
  error_message: null,
  browser_family: 'Safari iOS',
  user_agent: 'ua',
  platform: null,
  details: null,
  occurred_at: createdAt,
  created_at: createdAt,
};

describe('DeviceErrorsService', () => {
  it('guarda el reporte con la familia del navegador y los detalles sin user agent', async () => {
    const { service, query } = buildService([[/count\(\*\)/, { rows: [{ total: '0' }] }]]);

    await expect(service.record('u-1', report, 'req-1')).resolves.toEqual({ stored: true });

    const insert = query.mock.calls.find(([text]) => /insert into client_device_errors/.test(text as string));
    const params = insert?.[1] as unknown[];
    expect(params[0]).toBe('u-1');
    expect(params[3]).toBeNull();
    expect(params[4]).toBe('Safari iOS');
    expect(params[6]).toBe('iPhone');
    expect(JSON.parse(params[7] as string)).toEqual({
      secureContext: true,
      standalone: false,
      hasMediaDevices: true,
      hasBarcodeDetector: false,
      inAppBrowser: false,
    });
    expect(params[9]).toBe('req-1');
  });

  it('guarda null cuando faltan mensaje y plataforma', async () => {
    const { service, query } = buildService([]);
    const minimal: DeviceErrorDto = { ...report, client: { ...report.client, platform: undefined, userAgent: '' } };

    await service.record('u-1', minimal, 'req-1');

    const params = query.mock.calls[1]?.[1] as unknown[];
    expect(params[4]).toBe('Otro');
    expect(params[5]).toBeNull();
    expect(params[6]).toBeNull();
  });

  it('no guarda si el usuario superó el tope por hora', async () => {
    const { service, query } = buildService([[/count\(\*\)/, { rows: [{ total: String(DEVICE_ERRORS_PER_HOUR) }] }]]);

    await expect(service.record('u-1', report, 'req-1')).resolves.toEqual({ stored: false });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lista con filtros, zona horaria y paginación acotada', async () => {
    const { service, query } = buildService([
      [/count\(\*\)::text as total from client_device_errors e/, { rows: [{ total: '1' }] }],
      [/order by e.created_at desc/, { rows: [listRow] }],
    ]);

    const page = await service.list({
      errorName: 'NotAllowed',
      context: 'CAMERA_START',
      browserFamily: 'Safari',
      studentEmail: 'ana',
      dateFrom: '2026-12-01',
      dateTo: '2026-12-02',
      limit: 500,
      offset: -3,
    });

    expect(page).toEqual({
      rows: [expect.objectContaining({ id: 'e-1', studentName: 'Ana', details: {}, createdAt: createdAt.toISOString() })],
      total: 1,
      limit: 100,
      offset: 0,
    });
    const listCall = query.mock.calls.find(([text]) => /order by e.created_at desc/.test(text as string));
    expect(listCall?.[1]).toEqual([
      'America/Guayaquil',
      '2026-12-01',
      '2026-12-02',
      '%NotAllowed%',
      'CAMERA_START',
      '%Safari%',
      '%ana%',
      100,
      0,
    ]);
  });

  it('lista sin filtros con los valores por defecto y sin nombre', async () => {
    const { service } = buildService([
      [/order by e.created_at desc/, { rows: [{ ...listRow, first_name: null, details: { a: 1 } }] }],
    ]);

    const page = await service.list({});

    expect(page.limit).toBe(50);
    expect(page.total).toBe(0);
    expect(page.rows[0]).toEqual(expect.objectContaining({ studentName: null, details: { a: 1 } }));
  });

  it('resume por error y navegador', async () => {
    const summaryRow = {
      error_name: 'NotFoundError',
      context: 'CAMERA_START',
      browser_family: 'Safari iOS',
      count: '7',
      last_at: createdAt,
    };
    const { service, query } = buildService([[/group by/, { rows: [summaryRow] }]]);

    await expect(service.summary({ dateFrom: '2026-12-01' })).resolves.toEqual([
      {
        errorName: 'NotFoundError',
        context: 'CAMERA_START',
        browserFamily: 'Safari iOS',
        count: 7,
        lastAt: createdAt.toISOString(),
      },
    ]);
    expect(query.mock.calls[0]?.[1]).toEqual(['America/Guayaquil', '2026-12-01']);
    await expect(buildService([]).service.summary({})).resolves.toEqual([]);
  });

  it('purga los reportes viejos', async () => {
    const { service, query } = buildService([[/client_device_errors where created_at </, { rows: [], rowCount: 4 }]]);

    await expect(service.purgeOlderThan()).resolves.toBe(4);
    expect(query.mock.calls[0]?.[1]).toEqual([90]);
    await expect(buildService([]).service.purgeOlderThan(5)).resolves.toBe(0);
  });
});
