import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CircleCheck } from 'lucide-angular';
import { environment } from '../../../../environments/environment';
import type {
  AttendanceExitResponse,
  AttendanceScanResponse,
} from '../../../core/models/attendance.models';
import { apiErrorCode } from '../../../core/http/api-errors';
import type { PendingObservation, ScheduleBlock, StudentSchedule } from '../../../core/models/schedule.models';
import { PendingScanStore } from '../../../core/qr/pending-scan.store';
import { extractQrToken } from '../../../core/qr/qr-link';
import { AttendanceService } from '../../../core/services/attendance.service';
import { AuthService } from '../../../core/services/auth.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { fmt } from '../../../shared/format';
import { ScheduleForm, type ScheduleSubmission } from '../../../shared/schedule/schedule-form/schedule-form';
import { ScheduleSummary } from '../../../shared/schedule/schedule-summary';
import { Alert, Confirm, Icon, Rings } from '../../../shared/ui';
import { ObservationForm } from '../../components/observation-form/observation-form';
import { QrScannerPanel } from '../../components/qr-scanner-panel/qr-scanner-panel';
import { isObservationValid, OBSERVATION_MAX_LENGTH, OBSERVATION_MIN_LENGTH } from '../../observation/observation-rules';

interface ExitContext {
  qrToken: string;
  attendanceSessionId: string;
  entryAt: string | null;
  observationRequired: boolean;
}

const ALREADY_SOLVED_CODES = new Set(['OBSERVATION_ALREADY_SUBMITTED', 'OBSERVATION_NOT_REQUIRED', 'ATTENDANCE_NOT_FOUND']);
const SCAN_ERROR = 'No se pudo procesar el QR escaneado. Inténtalo de nuevo.';

@Component({
  selector: 'app-student-home',
  imports: [ReactiveFormsModule, Alert, Icon, Rings, ObservationForm, QrScannerPanel, ScheduleForm, ScheduleSummary],
  templateUrl: './student-home.html',
  styleUrl: './student-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentHome implements OnInit {
  private readonly scannerPanel = viewChild(QrScannerPanel);

  readonly auth = inject(AuthService);
  readonly fmt = fmt;
  readonly icons = { ok: CircleCheck };
  readonly showDevTools = !environment.production;
  readonly firstName = computed(() => this.auth.session()?.profile.firstName ?? '');

  private readonly attendanceService = inject(AttendanceService);
  private readonly fb = inject(FormBuilder);
  private readonly pendingScan = inject(PendingScanStore);
  private readonly scheduleService = inject(ScheduleService);
  private readonly confirm = inject(Confirm);

  /** Horario declarado en el período activo; null si todavía no lo hay. */
  readonly schedule = signal<StudentSchedule | null>(null);
  /** Mientras sea verdadero, en lugar del escáner se pide el horario. */
  readonly needsSchedule = signal(false);
  readonly savingSchedule = signal(false);
  readonly scheduleError = signal<string | null>(null);
  readonly scheduleJustSaved = signal(false);
  readonly periodName = signal<string | null>(null);

  readonly pendingObservation = signal<PendingObservation | null>(null);
  readonly savingObservation = signal(false);
  readonly observationError = signal<string | null>(null);
  readonly observationSent = signal(false);
  readonly teacherNotified = signal(false);
  readonly observationMinLength = OBSERVATION_MIN_LENGTH;
  readonly observationMaxLength = OBSERVATION_MAX_LENGTH;

  readonly title = computed(() => {
    if (this.exitContext()) {
      return 'Confirmar salida';
    }

    return this.pendingObservation() ? 'Entraste fuera de tu horario' : 'Escanear QR';
  });

  readonly isSubmitting = signal(false);
  readonly error = signal<string | null>(null);
  readonly result = signal<AttendanceScanResponse | null>(null);
  readonly exitResult = signal<AttendanceExitResponse | null>(null);
  readonly exitContext = signal<ExitContext | null>(null);

  readonly manualForm = this.fb.nonNullable.group({
    qrToken: [''],
  });

  readonly activityForm = this.fb.nonNullable.group({
    activitiesText: ['', [Validators.required]],
    observation: [''],
  });

  /** Error del campo de actividades: solo después de intentar enviar. */
  readonly activitiesInvalid = signal(false);
  readonly exitObservationInvalid = signal(false);

  private lastScannedToken = '';

  constructor() {
    // El aviso de campo vacío se quita en cuanto la persona empieza a escribir.
    this.activityForm.controls.activitiesText.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.activitiesInvalid.set(false));
    this.activityForm.controls.observation.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.exitObservationInvalid.set(false));
  }

  async ngOnInit(): Promise<void> {
    const pending = await this.loadHome();
    const pendingToken = this.pendingScan.take();

    // Con el horario pendiente, el QR de un enlace no se usa: ya habrá vencido cuando termine de llenarlo.
    if (pendingToken && !this.needsSchedule()) {
      await this.handleScannedToken(pendingToken);
    }

    if (!this.exitContext() && !this.pendingObservation()) {
      this.pendingObservation.set(pending);
    }
  }

  /** Si falla la consulta, la pantalla sigue con el escáner: el servidor decide si se puede registrar. */
  private async loadHome(): Promise<PendingObservation | null> {
    try {
      const home = await this.scheduleService.studentHome();

      this.schedule.set(home.schedule);
      this.periodName.set(home.activePeriod?.name ?? null);
      this.needsSchedule.set(home.scheduleRequired);

      return home.pendingObservation;
    } catch {
      this.needsSchedule.set(false);

      return null;
    }
  }

  async sendObservation(observation: string): Promise<void> {
    const pending = this.pendingObservation();

    if (!pending || this.savingObservation()) {
      return;
    }

    this.savingObservation.set(true);
    this.observationError.set(null);

    try {
      const sent = await this.attendanceService.submitObservation(pending.attendanceSessionId, observation);

      this.teacherNotified.set(sent.teacherNotified);
      this.observationSent.set(true);
      this.pendingObservation.set(null);
      this.result.set(null);
    } catch (error) {
      if (ALREADY_SOLVED_CODES.has(apiErrorCode(error) ?? '')) {
        this.pendingObservation.set(null);
        return;
      }

      this.observationError.set(errorMessage(error));
    } finally {
      this.savingObservation.set(false);
    }
  }

  postponeObservation(): void {
    this.pendingObservation.set(null);
    this.observationError.set(null);
    this.lastScannedToken = '';
  }

  asksReasonFor(attendanceSessionId: string): boolean {
    return this.pendingObservation()?.attendanceSessionId === attendanceSessionId;
  }

  async closeObservationSent(): Promise<void> {
    this.observationSent.set(false);
    this.lastScannedToken = '';
    this.pendingObservation.set(await this.loadHome());
  }

  async saveSchedule(submission: ScheduleSubmission): Promise<void> {
    if (this.savingSchedule()) {
      return;
    }

    const confirmed = await this.confirm.ask({
      title: '¿Guardar tu horario?',
      message: 'Después solo el administrador o tu tutor podrán cambiarlo, y una sola vez por ciclo.',
      confirmLabel: 'Guardar horario',
    });

    if (!confirmed) {
      return;
    }

    this.savingSchedule.set(true);
    this.scheduleError.set(null);

    try {
      this.schedule.set(await this.scheduleService.declare(submission.blocks as ScheduleBlock[]));
      this.needsSchedule.set(false);
      this.scheduleJustSaved.set(true);
    } catch (error) {
      if (apiErrorCode(error) === 'SCHEDULE_ALREADY_DECLARED') {
        await this.loadHome();
        this.needsSchedule.set(false);
        return;
      }

      this.scheduleError.set(errorMessage(error));
    } finally {
      this.savingSchedule.set(false);
    }
  }

  onTokenScanned(scanned: string): void {
    void this.handleScannedToken(extractQrToken(scanned));
  }

  async submitManualToken(): Promise<void> {
    const token = extractQrToken(this.manualForm.controls.qrToken.value);

    if (!token) {
      this.error.set('Pega un token QR para probar el flujo local.');
      return;
    }

    // Probar el mismo token otra vez desde las herramientas de desarrollo es intencional.
    this.lastScannedToken = '';
    await this.handleScannedToken(token);
  }

  async submitExit(): Promise<void> {
    const pendingExit = this.exitContext();

    if (!pendingExit || this.isSubmitting()) {
      return;
    }

    const activities = this.activityForm.controls.activitiesText.value
      .split(/\r?\n/)
      .map((activity) => activity.trim())
      .filter((activity) => activity.length > 0);

    const observation = this.activityForm.controls.observation.value.trim();

    this.activitiesInvalid.set(activities.length === 0);
    this.exitObservationInvalid.set(pendingExit.observationRequired && !isObservationValid(observation));

    if (this.activitiesInvalid() || this.exitObservationInvalid()) {
      return;
    }

    this.isSubmitting.set(true);
    this.error.set(null);

    try {
      const completedExit = await this.attendanceService.registerExit({
        qrToken: pendingExit.qrToken,
        attendanceSessionId: pendingExit.attendanceSessionId,
        activities,
        ...(pendingExit.observationRequired ? { observation } : {}),
      });

      this.exitResult.set(completedExit);
      this.exitContext.set(null);
      this.result.set(null);
      this.pendingObservation.set(null);
    } catch (error) {
      if (apiErrorCode(error) === 'OBSERVATION_REQUIRED') {
        this.exitContext.set({ ...pendingExit, observationRequired: true });
      }

      this.error.set(errorMessage(error));
    } finally {
      this.isSubmitting.set(false);
    }
  }

  resetExitFlow(): void {
    this.activitiesInvalid.set(false);
    this.exitObservationInvalid.set(false);
    this.exitContext.set(null);
    this.result.set(null);
    this.exitResult.set(null);
    this.error.set(null);
    this.activityForm.reset();
    this.lastScannedToken = '';
  }

  private async handleScannedToken(token: string): Promise<void> {
    if (this.isSubmitting() || token === this.lastScannedToken) {
      return;
    }

    this.isSubmitting.set(true);
    this.lastScannedToken = token;
    this.error.set(null);
    this.result.set(null);
    this.exitResult.set(null);
    this.observationSent.set(false);

    try {
      const response = await this.attendanceService.scanQr(token);

      this.result.set(response);
      this.scannerPanel()?.stop();

      if (response.action === 'EXIT_REQUIRES_ACTIVITIES') {
        this.activityForm.reset();
        this.exitContext.set({
          qrToken: token,
          attendanceSessionId: response.attendanceSessionId,
          entryAt: response.entryAt,
          observationRequired: response.observationRequired,
        });
      } else if (response.observationRequired && response.entryAt) {
        this.observationError.set(null);
        this.pendingObservation.set({
          attendanceSessionId: response.attendanceSessionId,
          entryAt: response.entryAt,
        });
      }
    } catch (error) {
      // El token que falló queda bloqueado: la cámara lo sigue viendo y no debe reenviarse en bucle.
      // El kiosko lo cambia cada pocos segundos, así que el siguiente QR sí se envía.
      if (apiErrorCode(error) === 'SCHEDULE_REQUIRED') {
        this.scheduleError.set(null);
        this.needsSchedule.set(true);
        this.lastScannedToken = '';
        return;
      }

      this.error.set(errorMessage(error));
    } finally {
      this.isSubmitting.set(false);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : SCAN_ERROR;
}
