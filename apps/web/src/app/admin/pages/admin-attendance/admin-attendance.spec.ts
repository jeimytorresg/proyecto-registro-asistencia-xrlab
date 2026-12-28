import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { AdminAttendance } from './admin-attendance';

const ROW = {
  id: 'att-1',
  studentEmail: 'ana@xrlab.test',
  studentName: 'Ana Pérez',
  teacherEmail: 'docente@xrlab.test',
  periodName: '2026-2027',
  kioskCode: 'XR-1',
  entryAt: '2026-12-01T18:00:00.000Z',
  exitAt: null,
  durationMinutes: null,
  status: 'OPEN',
  source: 'STUDENT_QR',
  activities: [{ id: 'a-1', description: 'Práctica' }, { id: 'a-2', description: 'Informe' }],
  entryWithinSchedule: null,
  scheduleObservation: null,
};
const PERIODS = [
  { id: 'p-1', name: 'Periodo actual', isActive: true },
  { id: 'p-0', name: 'Periodo pasado', isActive: false },
];

describe('AdminAttendance', () => {
  const attendance = vi.fn();
  const catalogs = vi.fn();
  const exportAttendance = vi.fn();

  beforeEach(() => {
    [attendance, catalogs, exportAttendance].forEach((mock) => mock.mockReset());
    attendance.mockResolvedValue({ rows: [ROW], total: 1, limit: 50, offset: 0 });
    catalogs.mockResolvedValue({ periods: PERIODS });
    exportAttendance.mockResolvedValue(undefined);
  });

  async function open(query: Record<string, string> = {}): Promise<ComponentFixture<AdminAttendance>> {
    TestBed.configureTestingModule({
      imports: [AdminAttendance],
      providers: [
        { provide: AdminPc4Service, useValue: { attendance, catalogs, exportAttendance } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    const fixture = TestBed.createComponent(AdminAttendance);
    await settle(fixture);
    return fixture;
  }

  async function settle(fixture: ComponentFixture<AdminAttendance>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const text = (fixture: ComponentFixture<AdminAttendance>): string =>
    (fixture.nativeElement as HTMLElement).textContent ?? '';
  const scheduleCell = (fixture: ComponentFixture<AdminAttendance>): string =>
    (fixture.nativeElement as HTMLElement).querySelector('td[data-label="Horario"]')?.textContent?.trim() ?? '';

  it('lista los registros con sus actividades', async () => {
    const fixture = await open();

    expect(attendance).toHaveBeenCalledWith({});
    expect(text(fixture)).toContain('Ana Pérez');
    expect(text(fixture)).toContain('Práctica; Informe');
  });

  it.each([
    [{ entryWithinSchedule: null }, '—'],
    [{ entryWithinSchedule: true }, 'En horario'],
    [{ entryWithinSchedule: false }, 'Sin motivo'],
    [{ entryWithinSchedule: false, scheduleObservation: 'Vine a practicar' }, 'Vine a practicar'],
  ])('muestra el horario de la entrada %o', async (overrides, expected) => {
    attendance.mockResolvedValue({ rows: [{ ...ROW, ...overrides }], total: 1, limit: 50, offset: 0 });

    const fixture = await open();

    expect(scheduleCell(fixture)).toContain(expected);
  });

  it('abre filtrado cuando llega desde el aviso de entrada fuera de horario', async () => {
    await open({ scheduleFlag: 'OUTSIDE' });

    expect(attendance).toHaveBeenCalledWith({ scheduleFlag: 'OUTSIDE' });
  });

  it('ignora un filtro de horario desconocido en la dirección', async () => {
    await open({ scheduleFlag: 'OTRO' });

    expect(attendance).toHaveBeenCalledWith({});
  });

  it('limpiar quita también el filtro que vino en la dirección', async () => {
    const fixture = await open({ scheduleFlag: 'OUTSIDE' });

    fixture.componentInstance.reset();
    await settle(fixture);

    expect(attendance).toHaveBeenLastCalledWith({});
  });

  it('exporta con los mismos filtros de la pantalla', async () => {
    const fixture = await open();
    fixture.componentInstance.form.patchValue({ status: 'OPEN', scheduleFlag: 'PENDING_OBSERVATION' });

    await fixture.componentInstance.exportExcel();

    expect(exportAttendance).toHaveBeenCalledWith({ status: 'OPEN', scheduleFlag: 'PENDING_OBSERVATION' });
  });

  it('avisa si falla la carga o la exportación', async () => {
    attendance.mockRejectedValue(new Error('Sin conexión'));
    exportAttendance.mockRejectedValue(new Error('No se pudo generar'));
    const fixture = await open();
    expect(text(fixture)).toContain('Sin conexión');

    await fixture.componentInstance.exportExcel();
    fixture.detectChanges();

    expect(text(fixture)).toContain('No se pudo generar');
  });

  it('sin resultados lo dice y sin la lista de periodos sigue funcionando', async () => {
    attendance.mockResolvedValue({ rows: [], total: 0, limit: 50, offset: 0 });
    catalogs.mockRejectedValue(new Error('x'));

    const fixture = await open();

    expect(text(fixture)).toContain('No hay registros en este periodo');
  });
});
