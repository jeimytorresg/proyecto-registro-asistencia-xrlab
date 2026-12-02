import { ApiError } from '../common/api-error';
import type { DatabaseService } from '../database/database.service';
import { KiosksAdminService } from './kiosks-admin.service';

function buildService(): { service: KiosksAdminService; query: jest.Mock } {
  const query = jest.fn();
  const service = new KiosksAdminService({ query } as unknown as DatabaseService);

  return { service, query };
}

const kioskRow = {
  id: 'k-1',
  code: 'XR-KIOSK-02',
  name: 'Kiosko 2',
  location: 'Planta baja',
  active: true,
  last_seen_at: new Date('2026-03-01T10:00:00.000Z'),
};

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
}

describe('KiosksAdminService.save', () => {
  it('sin id inserta con upsert por código y active=true por defecto', async () => {
    const { service, query } = buildService();
    query.mockResolvedValueOnce({ rows: [kioskRow] });

    const result = await service.save({ code: 'XR-KIOSK-02', name: 'Kiosko 2', location: 'Planta baja' });

    expect(query.mock.calls[0]?.[0]).toContain('insert into kiosks');
    expect(query.mock.calls[0]?.[1]).toEqual(['XR-KIOSK-02', 'Kiosko 2', 'Planta baja', true]);
    expect(result).toEqual({
      id: 'k-1',
      code: 'XR-KIOSK-02',
      name: 'Kiosko 2',
      location: 'Planta baja',
      active: true,
      lastSeenAt: '2026-03-01T10:00:00.000Z',
    });
  });

  it('con id actualiza usando el id como primer parámetro y respeta active=false', async () => {
    const { service, query } = buildService();
    query.mockResolvedValueOnce({ rows: [{ ...kioskRow, active: false, last_seen_at: null }] });

    const result = await service.save({
      id: 'k-1',
      code: 'XR-KIOSK-02',
      name: 'Kiosko 2',
      location: 'Planta baja',
      active: false,
    });

    expect(query.mock.calls[0]?.[0]).toContain('update kiosks');
    expect(query.mock.calls[0]?.[1]).toEqual(['k-1', 'XR-KIOSK-02', 'Kiosko 2', 'Planta baja', false]);
    expect(result.active).toBe(false);
    expect(result.lastSeenAt).toBeNull();
  });

  it('lanza 404 KIOSK_NOT_FOUND si el id a editar no existe', async () => {
    const { service, query } = buildService();
    query.mockResolvedValueOnce({ rows: [] });

    const error = await captureError(service.save({ id: 'k-x', code: 'C', name: 'N', location: 'L' }));

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).getStatus()).toBe(404);
    expect((error as ApiError).code).toBe('KIOSK_NOT_FOUND');
  });
});

describe('KiosksAdminService.deactivate', () => {
  it('desactiva el kiosko y devuelve id y estado', async () => {
    const { service, query } = buildService();
    query.mockResolvedValueOnce({ rows: [{ id: 'k-1', active: false }] });

    await expect(service.deactivate('k-1')).resolves.toEqual({ id: 'k-1', active: false });
    expect(query.mock.calls[0]?.[1]).toEqual(['k-1']);
  });

  it('lanza 404 KIOSK_NOT_FOUND si no existe', async () => {
    const { service, query } = buildService();
    query.mockResolvedValueOnce({ rows: [] });

    const error = await captureError(service.deactivate('k-x'));

    expect((error as ApiError).getStatus()).toBe(404);
    expect((error as ApiError).code).toBe('KIOSK_NOT_FOUND');
  });
});
