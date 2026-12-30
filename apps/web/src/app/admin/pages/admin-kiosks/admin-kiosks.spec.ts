import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { Confirm } from '../../../shared/ui';
import { CATALOGS, openAdminPage } from '../../testing/admin-page';
import { AdminKiosks } from './admin-kiosks';

const NEW_KIOSK = { '#k-code': 'XR-2', '#k-name': 'Pasillo', '#k-location': 'Piso 2' };

describe('AdminKiosks', () => {
  const catalogs = vi.fn();
  const saveKiosk = vi.fn();
  const deactivateKiosk = vi.fn();
  const ask = vi.fn();
  const open = () =>
    openAdminPage(AdminKiosks, [
      { provide: AdminPc4Service, useValue: { catalogs, saveKiosk, deactivateKiosk } },
      { provide: Confirm, useValue: { ask } },
    ]);

  beforeEach(() => {
    [catalogs, saveKiosk, deactivateKiosk, ask].forEach((mock) => mock.mockReset());
    catalogs.mockResolvedValue(CATALOGS);
    ask.mockResolvedValue(true);
  });

  it('registra un kiosko nuevo y vacía el formulario', async () => {
    const page = await open();
    page.fill(NEW_KIOSK);
    await page.submit();

    expect(saveKiosk).toHaveBeenCalledWith({ code: 'XR-2', name: 'Pasillo', location: 'Piso 2' });
    expect(page.alert('ok')).toBe('Kiosko guardado.');
    expect(page.value('#k-code')).toBe('');
  });

  it('edita uno existente', async () => {
    const page = await open();
    await page.click('Editar', 'Entrada');
    page.fill({ '#k-name': 'Entrada norte' });
    await page.submit();

    expect(saveKiosk).toHaveBeenCalledWith({ id: 'k-1', code: 'XR-1', name: 'Entrada norte', location: 'Lab' });
  });

  it('el error de un intento desaparece cuando el siguiente sale bien', async () => {
    saveKiosk.mockRejectedValueOnce(new Error('Ese código ya existe'));
    const page = await open();
    page.fill(NEW_KIOSK);
    await page.submit();
    expect(page.alert('err')).toContain('Ese código ya existe');

    page.fill({ '#k-code': 'XR-3' });
    await page.submit();

    expect(page.alert('ok')).toBe('Kiosko guardado.');
    expect(page.alert('err')).toBeNull();
  });

  it('solo desactiva si se confirma', async () => {
    ask.mockResolvedValueOnce(false);
    const page = await open();
    await page.click('Desactivar', 'Entrada');
    expect(deactivateKiosk).not.toHaveBeenCalled();

    await page.click('Desactivar', 'Entrada');
    expect(deactivateKiosk).toHaveBeenCalledWith('k-1');
    expect(page.alert('ok')).toBe('Kiosko desactivado.');
  });

  it('un error al desactivar borra el mensaje de éxito anterior', async () => {
    const page = await open();
    page.fill(NEW_KIOSK);
    await page.submit();
    deactivateKiosk.mockRejectedValue(new Error('Tiene una sesión abierta'));

    await page.click('Desactivar', 'Entrada');

    expect(page.alert('err')).toContain('Tiene una sesión abierta');
    expect(page.alert('ok')).toBeNull();
  });
});
