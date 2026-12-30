import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { Confirm } from '../../../shared/ui';
import { CATALOGS, openAdminPage } from '../../testing/admin-page';
import { AdminTeachers } from './admin-teachers';

const NEW_TEACHER = { '#t-email': 'eva@xrlab.test', '#t-first': 'Eva', '#t-last': 'Ruiz' };

describe('AdminTeachers', () => {
  const catalogs = vi.fn();
  const saveTeacher = vi.fn();
  const resetTeacherAccess = vi.fn();
  const deactivateTeacher = vi.fn();
  const ask = vi.fn();
  const open = () =>
    openAdminPage(AdminTeachers, [
      { provide: AdminPc4Service, useValue: { catalogs, saveTeacher, resetTeacherAccess, deactivateTeacher } },
      { provide: Confirm, useValue: { ask } },
    ]);

  beforeEach(() => {
    [catalogs, saveTeacher, resetTeacherAccess, deactivateTeacher, ask].forEach((mock) => mock.mockReset());
    catalogs.mockResolvedValue(CATALOGS);
    saveTeacher.mockResolvedValue({ institutionalEmail: 'eva@xrlab.test', firstAccessPending: true });
    resetTeacherAccess.mockResolvedValue({ email: 'docente@xrlab.test', firstAccessPending: true });
    ask.mockResolvedValue(true);
  });

  it('al registrar a un docente explica cómo activa su cuenta', async () => {
    const page = await open();
    page.fill(NEW_TEACHER);
    await page.submit();

    expect(saveTeacher).toHaveBeenCalledWith({ institutionalEmail: 'eva@xrlab.test', firstName: 'Eva', lastName: 'Ruiz' });
    expect(page.alert('ok')).toContain('eva@xrlab.test debe abrir el login');
  });

  it('restablece el acceso solo si se confirma', async () => {
    ask.mockResolvedValueOnce(false);
    const page = await open();
    await page.click('Restablecer acceso', 'Diego');
    expect(resetTeacherAccess).not.toHaveBeenCalled();

    await page.click('Restablecer acceso', 'Diego');
    expect(resetTeacherAccess).toHaveBeenCalledWith('t-1');
    expect(page.alert('ok')).toContain('Se restableció el acceso de docente@xrlab.test');
  });

  it('si no puede desactivar muestra el error y no un éxito anterior', async () => {
    const page = await open();
    page.fill(NEW_TEACHER);
    await page.submit();
    deactivateTeacher.mockRejectedValue(new Error('Tiene estudiantes a cargo'));

    await page.click('Desactivar', 'Diego');

    expect(page.alert('err')).toContain('Tiene estudiantes a cargo');
    expect(page.alert('ok')).toBeNull();
  });
});
