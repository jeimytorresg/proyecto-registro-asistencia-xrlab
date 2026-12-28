import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiRequestError } from '../../../core/http/api-errors';
import { PendingScanStore } from '../../../core/qr/pending-scan.store';
import { AttendanceService } from '../../../core/services/attendance.service';
import { AuthService } from '../../../core/services/auth.service';
import { DeviceErrorReporterService } from '../../../core/services/device-error-reporter.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { SCANNER_PLATFORM } from '../../scanner/scanner-platform';
import { fakePlatform } from '../../scanner/scanner-platform.fake';
import { StudentHome } from './student-home';

const ENTRY_AT = '2026-12-01T18:00:00.000Z';
const OBSERVATION = 'Vine a terminar la práctica';
const PENDING = { attendanceSessionId: 'att-1', entryAt: ENTRY_AT };
const HOME = {
  student: { id: 'st-1', firstName: 'Ana', lastName: 'Pérez' },
  activePeriod: { id: 'p-1', name: '2026-2027' },
  schedule: null,
  scheduleRequired: false,
  pendingObservation: null,
};
const ENTRY = {
  action: 'ENTRY_REGISTERED',
  attendanceSessionId: 'att-1',
  entryAt: ENTRY_AT,
  observationRequired: false,
  message: 'ok',
};
const EXIT = { ...ENTRY, action: 'EXIT_REQUIRES_ACTIVITIES' };
const EXIT_DONE = {
  action: 'EXIT_REGISTERED',
  attendanceSessionId: 'att-1',
  entryAt: ENTRY_AT,
  exitAt: '2026-12-01T20:00:00.000Z',
  durationMinutes: 120,
  activities: ['Práctica'],
  message: 'ok',
};

describe('StudentHome', () => {
  const studentHome = vi.fn();
  const declare = vi.fn();
  const scanQr = vi.fn();
  const registerExit = vi.fn();
  const submitObservation = vi.fn();
  const take = vi.fn();

  beforeEach(() => {
    [studentHome, declare, scanQr, registerExit, submitObservation, take].forEach((mock) => mock.mockReset());
    studentHome.mockResolvedValue(HOME);
    scanQr.mockResolvedValue(ENTRY);
    registerExit.mockResolvedValue(EXIT_DONE);
    submitObservation.mockResolvedValue({ attendanceSessionId: 'att-1', teacherNotified: true });
    take.mockReturnValue(null);
  });

  async function open(): Promise<ComponentFixture<StudentHome>> {
    TestBed.configureTestingModule({
      imports: [StudentHome],
      providers: [
        { provide: AuthService, useValue: { session: () => ({ profile: { firstName: 'Ana' } }) } },
        { provide: AttendanceService, useValue: { scanQr, registerExit, submitObservation } },
        { provide: ScheduleService, useValue: { studentHome, declare } },
        { provide: PendingScanStore, useValue: { take } },
        { provide: SCANNER_PLATFORM, useValue: fakePlatform() },
        { provide: DeviceErrorReporterService, useValue: { report: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(StudentHome);
    await settle(fixture);
    return fixture;
  }

  async function settle(fixture: ComponentFixture<StudentHome>): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  async function scan(fixture: ComponentFixture<StudentHome>, token = 'qr-1'): Promise<void> {
    fixture.componentInstance.onTokenScanned(token);
    await settle(fixture);
  }

  function page(fixture: ComponentFixture<StudentHome>): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function text(fixture: ComponentFixture<StudentHome>): string {
    return page(fixture).textContent ?? '';
  }

  async function submitForm(
    fixture: ComponentFixture<StudentHome>,
    fields: Record<string, string>,
  ): Promise<void> {
    Object.entries(fields).forEach(([id, value]) => {
      const field = page(fixture).querySelector(`#${id}`) as HTMLTextAreaElement;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    });
    page(fixture).querySelector('form.stack')?.dispatchEvent(new Event('submit'));
    await settle(fixture);
  }

  it('una entrada en su horario se confirma sin pedir nada más', async () => {
    const fixture = await open();

    await scan(fixture);

    expect(text(fixture)).toContain('Entrada registrada');
    expect(page(fixture).querySelector('app-observation-form')).toBeNull();
  });

  it('una entrada fuera de horario pide el motivo y lo envía al docente', async () => {
    scanQr.mockResolvedValue({ ...ENTRY, observationRequired: true });
    const fixture = await open();

    await scan(fixture);
    expect(page(fixture).querySelector('h1')?.textContent).toContain('Entraste fuera de tu horario');
    expect(page(fixture).querySelector('.sheet')).toBeNull();

    await submitForm(fixture, { observation: OBSERVATION });

    expect(submitObservation).toHaveBeenCalledWith('att-1', OBSERVATION);
    expect(text(fixture)).toContain('Motivo enviado');
    expect(text(fixture)).toContain('tu docente ya puede leer el motivo');
  });

  it('al volver a abrir la app pide de nuevo el motivo pendiente', async () => {
    studentHome.mockResolvedValue({ ...HOME, pendingObservation: PENDING });

    const fixture = await open();

    expect(page(fixture).querySelector('app-observation-form')).not.toBeNull();
  });

  it('al dejarlo para después confirma que la entrada sí quedó registrada', async () => {
    scanQr.mockResolvedValue({ ...ENTRY, observationRequired: true });
    const fixture = await open();
    await scan(fixture);

    fixture.componentInstance.postponeObservation();
    await settle(fixture);

    expect(page(fixture).querySelector('.sheet')?.textContent).toContain('Entrada registrada');
  });

  it('se puede dejar para después y seguir con el escáner', async () => {
    studentHome.mockResolvedValue({ ...HOME, pendingObservation: PENDING });
    const fixture = await open();

    fixture.componentInstance.postponeObservation();
    await settle(fixture);

    expect(page(fixture).querySelector('app-qr-scanner-panel')).not.toBeNull();
  });

  it('si el envío falla conserva el formulario con el error', async () => {
    studentHome.mockResolvedValue({ ...HOME, pendingObservation: PENDING });
    submitObservation.mockRejectedValue(new Error('Sin conexión'));
    const fixture = await open();

    await submitForm(fixture, { observation: OBSERVATION });

    expect(text(fixture)).toContain('Sin conexión');
    expect(page(fixture).querySelector('app-observation-form')).not.toBeNull();
  });

  it('si el motivo ya se había enviado vuelve al escáner sin error', async () => {
    studentHome.mockResolvedValue({ ...HOME, pendingObservation: PENDING });
    submitObservation.mockRejectedValue(
      new ApiRequestError('Ya lo escribiste', 'OBSERVATION_ALREADY_SUBMITTED', 409),
    );
    const fixture = await open();

    await submitForm(fixture, { observation: OBSERVATION });

    expect(page(fixture).querySelector('app-qr-scanner-panel')).not.toBeNull();
    expect(text(fixture)).not.toContain('Ya lo escribiste');
  });

  it('al cerrar el aviso revisa si queda otro motivo pendiente', async () => {
    studentHome.mockResolvedValue({ ...HOME, pendingObservation: PENDING });
    const fixture = await open();
    await submitForm(fixture, { observation: OBSERVATION });
    studentHome.mockResolvedValue(HOME);

    await fixture.componentInstance.closeObservationSent();
    await settle(fixture);

    expect(studentHome).toHaveBeenCalledTimes(2);
    expect(text(fixture)).not.toContain('Motivo enviado');
    expect(page(fixture).querySelector('app-qr-scanner-panel')).not.toBeNull();
  });

  it('la salida normal solo pide las actividades', async () => {
    scanQr.mockResolvedValue(EXIT);
    const fixture = await open();
    await scan(fixture);
    expect(page(fixture).querySelector('#exitObservation')).toBeNull();

    await submitForm(fixture, { activitiesText: 'Práctica\n\n Informe ' });

    expect(registerExit).toHaveBeenCalledWith({
      qrToken: 'qr-1',
      attendanceSessionId: 'att-1',
      activities: ['Práctica', 'Informe'],
    });
    expect(text(fixture)).toContain('Salida registrada');
    expect(text(fixture)).toContain('2 h');
  });

  it('con el motivo pendiente no deja confirmar la salida sin escribirlo', async () => {
    scanQr.mockResolvedValue({ ...EXIT, observationRequired: true });
    const fixture = await open();
    await scan(fixture);

    await submitForm(fixture, { activitiesText: 'Práctica' });
    expect(registerExit).not.toHaveBeenCalled();
    expect(text(fixture)).toContain('Escribe al menos 10 caracteres.');

    await submitForm(fixture, { exitObservation: OBSERVATION });
    expect(registerExit).toHaveBeenCalledWith(expect.objectContaining({ observation: OBSERVATION }));
  });

  it('si el servidor dice que falta el motivo, aparece el campo', async () => {
    scanQr.mockResolvedValue(EXIT);
    registerExit.mockRejectedValue(new ApiRequestError('Falta el motivo', 'OBSERVATION_REQUIRED', 422));
    const fixture = await open();
    await scan(fixture);

    await submitForm(fixture, { activitiesText: 'Práctica' });

    expect(page(fixture).querySelector('#exitObservation')).not.toBeNull();
    expect(text(fixture)).toContain('Falta el motivo');
  });

  it('con un QR abierto desde el enlace registra primero y luego pide el motivo anterior', async () => {
    studentHome.mockResolvedValue({ ...HOME, pendingObservation: PENDING });
    take.mockReturnValue('qr-enlace');
    scanQr.mockResolvedValue({ ...ENTRY, attendanceSessionId: 'att-hoy' });

    const fixture = await open();

    expect(scanQr).toHaveBeenCalledWith('qr-enlace');
    expect(page(fixture).querySelector('app-observation-form')).not.toBeNull();
    expect(page(fixture).querySelector('.sheet')?.textContent).toContain('Entrada registrada');
  });

  it('sin horario declarado pide el horario y no usa el QR del enlace', async () => {
    studentHome.mockResolvedValue({ ...HOME, scheduleRequired: true });
    take.mockReturnValue('qr-enlace');

    const fixture = await open();

    expect(page(fixture).querySelector('app-schedule-form')).not.toBeNull();
    expect(scanQr).not.toHaveBeenCalled();
  });

  it('si no se puede consultar el inicio deja el escáner disponible', async () => {
    studentHome.mockRejectedValue(new Error('Sin conexión'));

    const fixture = await open();

    expect(page(fixture).querySelector('app-qr-scanner-panel')).not.toBeNull();
  });

  it('un QR rechazado muestra el error y no se reenvía en bucle', async () => {
    scanQr.mockRejectedValue(new Error('El QR ya venció'));
    const fixture = await open();

    await scan(fixture);
    await scan(fixture);

    expect(scanQr).toHaveBeenCalledTimes(1);
    expect(text(fixture)).toContain('El QR ya venció');
  });
});
