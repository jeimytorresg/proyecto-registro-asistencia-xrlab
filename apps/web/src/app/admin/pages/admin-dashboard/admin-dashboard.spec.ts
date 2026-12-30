import { AdminService } from '../../../core/services/admin.service';
import { openAdminPage } from '../../testing/admin-page';
import { AdminDashboard } from './admin-dashboard';

const SUMMARY = {
  studentsInside: 3,
  entriesToday: 12,
  exitsToday: 9,
  incompleteSessions: 1,
  totalHoursCurrentPeriod: 40.5,
  latestRows: [],
};

describe('AdminDashboard', () => {
  const getDashboard = vi.fn();
  const open = () => openAdminPage(AdminDashboard, [{ provide: AdminService, useValue: { getDashboard } }]);

  beforeEach(() => {
    getDashboard.mockReset();
    getDashboard.mockResolvedValue(SUMMARY);
  });

  it('muestra los totales y avisa cuando aún no hay registros', async () => {
    const page = await open();

    expect(page.text()).toContain('Estudiantes dentro ahora');
    expect(page.text()).toContain('12');
    expect(page.text()).toContain('Todavía no hay registros en el periodo activo');
  });

  it('si falla lo dice, y al actualizar se recupera', async () => {
    getDashboard.mockRejectedValueOnce(new Error('Sin conexión'));
    const page = await open();
    expect(page.alert('err')).toContain('Sin conexión');

    await page.click('Actualizar');

    expect(page.alert('err')).toBeNull();
    expect(page.text()).toContain('Entradas hoy');
  });
});
