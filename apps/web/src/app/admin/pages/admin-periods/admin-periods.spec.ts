import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { Confirm } from '../../../shared/ui';
import { CATALOGS, openAdminPage } from '../../testing/admin-page';
import { AdminPeriods } from './admin-periods';

const NEW_PERIOD = { '#p-name': '2027-A', '#p-start': '2027-04-01', '#p-end': '2027-08-31' };

describe('AdminPeriods', () => {
  const catalogs = vi.fn();
  const savePeriod = vi.fn();
  const activatePeriod = vi.fn();
  const closePeriod = vi.fn();
  const ask = vi.fn();
  const open = () =>
    openAdminPage(AdminPeriods, [
      { provide: AdminPc4Service, useValue: { catalogs, savePeriod, activatePeriod, closePeriod } },
      { provide: Confirm, useValue: { ask } },
    ]);

  beforeEach(() => {
    [catalogs, savePeriod, activatePeriod, closePeriod, ask].forEach((mock) => mock.mockReset());
    catalogs.mockResolvedValue(CATALOGS);
    ask.mockResolvedValue(true);
  });

  it('registra un periodo con sus fechas', async () => {
    const page = await open();
    page.fill(NEW_PERIOD);
    await page.submit();

    expect(savePeriod).toHaveBeenCalledWith({ name: '2027-A', startDate: '2027-04-01', endDate: '2027-08-31' });
    expect(page.alert('ok')).toBe('Periodo guardado.');
  });

  it('carga en el formulario el periodo que se edita', async () => {
    const page = await open();
    await page.click('Editar', 'Periodo pasado');

    expect(page.value('#p-name')).toBe('Periodo pasado');
    expect(page.value('#p-end')).toBe('2026-08-31');
  });

  it('activa un periodo y cierra otro solo si se confirma', async () => {
    const page = await open();
    await page.click('Activar', 'Periodo pasado');
    expect(activatePeriod).toHaveBeenCalledWith('p-0');

    ask.mockResolvedValueOnce(false);
    await page.click('Cerrar', 'Periodo actual');
    expect(closePeriod).not.toHaveBeenCalled();
    await page.click('Cerrar', 'Periodo actual');
    expect(closePeriod).toHaveBeenCalledWith('p-1');
  });

  it('el error de un intento desaparece cuando el siguiente sale bien', async () => {
    savePeriod.mockRejectedValueOnce(new Error('Las fechas se cruzan'));
    const page = await open();
    page.fill(NEW_PERIOD);
    await page.submit();
    expect(page.alert('err')).toContain('Las fechas se cruzan');

    await page.submit();

    expect(page.alert('ok')).toBe('Periodo guardado.');
    expect(page.alert('err')).toBeNull();
  });

  it.each([
    ['Activar', 'Periodo pasado', activatePeriod],
    ['Cerrar', 'Periodo actual', closePeriod],
  ])('si falla %s muestra el error y no un éxito anterior', async (label, row, action) => {
    const page = await open();
    page.fill(NEW_PERIOD);
    await page.submit();
    action.mockRejectedValue(new Error('No se pudo'));

    await page.click(label, row);

    expect(page.alert('err')).toContain('No se pudo');
    expect(page.alert('ok')).toBeNull();
  });
});
