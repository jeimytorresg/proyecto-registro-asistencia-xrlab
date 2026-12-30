import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { CATALOGS, openAdminPage } from '../../testing/admin-page';
import { AdminStudentDetail } from './admin-student-detail';

const SCHEDULE = {
  id: 'sch-1',
  blocks: [{ dayOfWeek: 1, startTime: '09:00', endTime: '11:00' }],
  weeklyMinutes: 120,
  declaredAt: '2026-12-01T18:00:00.000Z',
  changesRemaining: 1,
  lastChangedAt: null,
  lastChangeReason: null,
};

describe('AdminStudentDetail', () => {
  const catalogs = vi.fn();
  const forStudent = vi.fn();
  const changeForStudent = vi.fn();
  const open = (id = 's-1') =>
    openAdminPage(AdminStudentDetail, [
      { provide: AdminPc4Service, useValue: { catalogs } },
      { provide: ScheduleService, useValue: { forStudent, changeForStudent } },
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id })) } },
    ]);

  beforeEach(() => {
    [catalogs, forStudent, changeForStudent].forEach((mock) => mock.mockReset());
    catalogs.mockResolvedValue(CATALOGS);
    forStudent.mockResolvedValue(SCHEDULE);
    changeForStudent.mockResolvedValue({ ...SCHEDULE, changesRemaining: 0 });
  });

  it('cambia el horario con su motivo y ya no deja cambiarlo otra vez', async () => {
    const page = await open();
    expect(page.text()).toContain('Ana Pérez');

    await page.click('Cambiar horario');
    page.fill({ '#schedule-reason': 'Cambió de turno' });
    await page.submit();

    expect(changeForStudent).toHaveBeenCalledWith('s-1', SCHEDULE.blocks, 'Cambió de turno');
    expect(page.alert('ok')).toBe('Horario cambiado. Se avisó al estudiante.');
    expect(page.text()).not.toContain('Cambiar horario');
  });

  it('sin motivo no guarda', async () => {
    const page = await open();
    await page.click('Cambiar horario');
    await page.submit();

    expect(changeForStudent).not.toHaveBeenCalled();
    expect(page.text()).toContain('Escribe el motivo');
  });

  it('a quien no declaró horario se le puede cargar uno', async () => {
    forStudent.mockResolvedValue(null);

    expect((await open()).text()).toContain('Cargar horario');
  });

  it('avisa si el estudiante no existe', async () => {
    expect((await open('s-9')).alert('err')).toContain('No encontramos al estudiante');
  });

  it('avisa si no se pudo cargar', async () => {
    forStudent.mockRejectedValue(new Error('Sin conexión'));

    expect((await open()).alert('err')).toContain('Sin conexión');
  });

  it('si no se pudo guardar conserva el formulario con el error', async () => {
    changeForStudent.mockRejectedValue(new Error('Ya usó su cambio'));
    const page = await open();
    await page.click('Cambiar horario');
    page.fill({ '#schedule-reason': 'Cambió de turno' });
    await page.submit();

    expect(page.alert('err')).toContain('Ya usó su cambio');
    expect(page.value('#schedule-reason')).toBe('Cambió de turno');
  });
});
