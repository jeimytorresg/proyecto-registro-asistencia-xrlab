import { AdminDeviceErrorsService } from '../../../core/services/admin-device-errors.service';
import { openAdminPage } from '../../testing/admin-page';
import { AdminDeviceErrors } from './admin-device-errors';

const LAST_AT = '2026-12-01T18:00:00.000Z';

describe('AdminDeviceErrors', () => {
  const summary = vi.fn();
  const list = vi.fn();
  const open = () =>
    openAdminPage(AdminDeviceErrors, [{ provide: AdminDeviceErrorsService, useValue: { summary, list } }]);

  beforeEach(() => {
    [summary, list].forEach((mock) => mock.mockReset());
    summary.mockResolvedValue([
      { browserFamily: 'Safari', context: 'CAMERA_START', errorName: 'NotAllowedError', count: 7, lastAt: LAST_AT },
    ]);
    list.mockResolvedValue({ rows: [], total: 0, limit: 50, offset: 0 });
  });

  it('resume los errores por navegador con el momento en palabras', async () => {
    const page = await open();

    expect(page.text()).toContain('Safari');
    expect(page.text()).toContain('Abrir la cámara');
    expect(page.text()).toContain('No hay reportes con esos filtros');
  });

  it('el resumen solo se filtra por fechas; la lista, por todo', async () => {
    const page = await open();
    page.fill({ '#de-browser': 'Safari', '#de-from': '2026-12-01' });
    await page.submit();

    expect(summary).toHaveBeenLastCalledWith({ dateFrom: '2026-12-01' });
    expect(list).toHaveBeenLastCalledWith({ browserFamily: 'Safari', dateFrom: '2026-12-01' });
  });

  it('si falla lo dice', async () => {
    list.mockRejectedValue(new Error('Sin conexión'));

    expect((await open()).alert('err')).toContain('Sin conexión');
  });
});
