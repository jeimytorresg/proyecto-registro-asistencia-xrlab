import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { CATALOGS, openAdminPage } from '../../testing/admin-page';
import { AdminManualRecords } from './admin-manual-records';

const RECORD = {
  '#m-student': 's-1',
  '#m-entry': '2026-12-01T10:00',
  '#m-exit': '2026-12-01T12:00',
  '#m-activities': 'Práctica\n\n  Informe  ',
  '#m-reason': 'Olvidó registrar',
};

describe('AdminManualRecords', () => {
  const catalogs = vi.fn();
  const manualRecord = vi.fn();
  const voidIncompleteSessions = vi.fn();
  const open = () =>
    openAdminPage(AdminManualRecords, [
      { provide: AdminPc4Service, useValue: { catalogs, manualRecord, voidIncompleteSessions } },
    ]);

  beforeEach(() => {
    [catalogs, manualRecord, voidIncompleteSessions].forEach((mock) => mock.mockReset());
    catalogs.mockResolvedValue(CATALOGS);
    manualRecord.mockResolvedValue({ id: 'a-1', status: 'COMPLETED', source: 'ADMIN_MANUAL', durationMinutes: 120 });
  });

  it('guarda el registro con horas en UTC y una actividad por línea', async () => {
    const page = await open();
    page.fill(RECORD);
    await page.submit();

    expect(manualRecord).toHaveBeenCalledWith({
      attendanceSessionId: undefined,
      studentId: 's-1',
      teacherId: undefined,
      kioskId: undefined,
      entryAt: new Date('2026-12-01T10:00').toISOString(),
      exitAt: new Date('2026-12-01T12:00').toISOString(),
      activities: ['Práctica', 'Informe'],
      reason: 'Olvidó registrar',
    });
    expect(page.alert('ok')).toContain('Registro guardado');
  });

  it.each([
    [0, 'No había sesiones incompletas por cerrar.'],
    [1, 'Se cerró 1 sesión incompleta.'],
    [4, 'Se cerraron 4 sesiones incompletas.'],
  ])('al cerrar %i sesiones incompletas lo dice', async (voided, expected) => {
    voidIncompleteSessions.mockResolvedValue({ voided, ids: [] });
    const page = await open();
    await page.click('Cerrar sesiones incompletas');

    expect(page.alert('ok')).toBe(expected);
  });

  it('si no puede cerrarlas muestra el error y no un éxito anterior', async () => {
    voidIncompleteSessions.mockRejectedValue(new Error('No se pudo'));
    const page = await open();
    page.fill(RECORD);
    await page.submit();

    await page.click('Cerrar sesiones incompletas');

    expect(page.alert('err')).toContain('No se pudo');
    expect(page.alert('ok')).toBeNull();
  });
});
