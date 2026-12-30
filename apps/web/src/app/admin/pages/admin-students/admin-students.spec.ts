import { signal } from '@angular/core';
import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { AuthService } from '../../../core/services/auth.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { Confirm } from '../../../shared/ui';
import { CATALOGS, openAdminPage } from '../../testing/admin-page';
import { AdminStudents } from './admin-students';

const NEW_STUDENT = { '#s-code': 'EST-2', '#s-email': 'luis@xrlab.test', '#s-first': 'Luis', '#s-last': 'Mora' };

describe('AdminStudents', () => {
  const catalogs = vi.fn();
  const saveStudent = vi.fn();
  const resetStudentAccess = vi.fn();
  const deactivateStudent = vi.fn();
  const status = vi.fn();
  const ask = vi.fn();
  const open = (role: 'ADMIN' | 'TEACHER' = 'ADMIN') =>
    openAdminPage(AdminStudents, [
      { provide: AdminPc4Service, useValue: { catalogs, saveStudent, resetStudentAccess, deactivateStudent } },
      { provide: ScheduleService, useValue: { status } },
      { provide: AuthService, useValue: { role: signal(role) } },
      { provide: Confirm, useValue: { ask } },
    ]);

  beforeEach(() => {
    [catalogs, saveStudent, resetStudentAccess, deactivateStudent, status, ask].forEach((mock) => mock.mockReset());
    catalogs.mockResolvedValue(CATALOGS);
    status.mockResolvedValue({ rows: [{ studentId: 's-1' }] });
    saveStudent.mockResolvedValue({ email: 'luis@xrlab.test', firstAccessPending: true });
    resetStudentAccess.mockResolvedValue({ email: 'ana@xrlab.test', firstAccessPending: true });
    ask.mockResolvedValue(true);
  });

  it('marca a quien no declaró su horario', async () => {
    const page = await open();

    expect(status).toHaveBeenCalledWith({ missingOnly: true });
    expect(page.text()).toContain('Sin horario');
  });

  it('si no se sabe quién falta, la lista igual se muestra sin marcas', async () => {
    status.mockRejectedValue(new Error('caído'));
    const page = await open();

    expect(page.text()).toContain('Ana Pérez');
    expect(page.text()).not.toContain('Sin horario');
  });

  it('registra a un estudiante con su docente y explica cómo activa la cuenta', async () => {
    const page = await open();
    page.fill({ ...NEW_STUDENT, '#s-teacher': 't-1' });
    await page.submit();

    expect(saveStudent).toHaveBeenCalledWith({
      universityCode: 'EST-2',
      email: 'luis@xrlab.test',
      firstName: 'Luis',
      lastName: 'Mora',
      teacherId: 't-1',
    });
    expect(page.alert('ok')).toContain('luis@xrlab.test debe abrir el login');
  });

  it('un docente no puede restablecer accesos', async () => {
    const page = await open('TEACHER');

    expect(page.text()).not.toContain('Restablecer acceso');
    expect(page.text()).toContain('Desactivar');
  });

  it('restablece el acceso cuando se confirma', async () => {
    const page = await open();
    await page.click('Restablecer acceso', 'Ana');

    expect(resetStudentAccess).toHaveBeenCalledWith('s-1');
    expect(page.alert('ok')).toContain('Se restableció el acceso de ana@xrlab.test');
  });

  it('si no puede desactivar muestra el error y no un éxito anterior', async () => {
    const page = await open();
    page.fill(NEW_STUDENT);
    await page.submit();
    deactivateStudent.mockRejectedValue(new Error('No se pudo'));

    await page.click('Desactivar', 'Ana');

    expect(page.alert('err')).toContain('No se pudo');
    expect(page.alert('ok')).toBeNull();
  });
});
