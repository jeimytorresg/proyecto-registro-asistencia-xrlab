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
import type { ScheduleBlock, StudentSchedule } from '../../../core/models/schedule.models';
import { PendingScanStore } from '../../../core/qr/pending-scan.store';
import { extractQrToken } from '../../../core/qr/qr-link';
import { AttendanceService } from '../../../core/services/attendance.service';
import { AuthService } from '../../../core/services/auth.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { fmt } from '../../../shared/format';
import { ScheduleForm, type ScheduleSubmission } from '../../../shared/schedule/schedule-form/schedule-form';
import { ScheduleSummary } from '../../../shared/schedule/schedule-summary';
import { Alert, Confirm, Icon, Rings } from '../../../shared/ui';
import { QrScannerPanel } from '../../components/qr-scanner-panel/qr-scanner-panel';

interface ExitContext {
  qrToken: string;
  attendanceSessionId: string;
  entryAt: string | null;
}

const SCAN_ERROR = 'No se pudo procesar el QR escaneado. Inténtalo de nuevo.';

@Component({
  selector: 'app-student-home',
  imports: [ReactiveFormsModule, Alert, Icon, Rings, QrScannerPanel, ScheduleForm, ScheduleSummary],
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
  });

  /** Error del campo de actividades: solo después de intentar enviar. */
  readonly activitiesInvalid = signal(false);

  private lastScannedToken = '';

  constructor() {
    // El aviso de campo vacío se quita en cuanto la persona empieza a escribir.
    this.activityForm.controls.activitiesText.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.activitiesInvalid.set(false));
  }

  async ngOnInit(): Promise<void> {
    await this.loadSchedule();

    const pendingToken = this.pendingScan.take();

    // Con el horario pendiente, el QR de un enlace no se usa: ya habrá vencido cuando termine de llenarlo.
    if (pendingToken && !this.needsSchedule()) {
      void this.handleScannedToken(pendingToken);
    }
  }

  /** Si falla la consulta, la pantalla sigue con el escáner: el servidor decide si se puede registrar. */
  private async loadSchedule(): Promise<void> {
    try {
      const home = await this.scheduleService.studentHome();

      this.schedule.set(home.schedule);
      this.periodName.set(home.activePeriod?.name ?? null);
      this.needsSchedule.set(home.scheduleRequired);
    } catch {
      this.needsSchedule.set(false);
    }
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
        await this.loadSchedule();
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

    if (activities.length === 0) {
      this.activitiesInvalid.set(true);
      return;
    }

    this.activitiesInvalid.set(false);
    this.isSubmitting.set(true);
    this.error.set(null);

    try {
      const completedExit = await this.attendanceService.registerExit({
        qrToken: pendingExit.qrToken,
        attendanceSessionId: pendingExit.attendanceSessionId,
        activities,
      });

      this.exitResult.set(completedExit);
      this.exitContext.set(null);
      this.result.set(null);
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.isSubmitting.set(false);
    }
  }

  resetExitFlow(): void {
    this.activitiesInvalid.set(false);
    this.exitContext.set(null);
    this.result.set(null);
    this.exitResult.set(null);
    this.error.set(null);
    this.activityForm.reset({
      activitiesText: '',
    });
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

    try {
      const response = await this.attendanceService.scanQr(token);

      this.result.set(response);
      this.scannerPanel()?.stop();

      if (response.action === 'EXIT_REQUIRES_ACTIVITIES') {
        this.activityForm.reset({
          activitiesText: '',
        });
        this.exitContext.set({
          qrToken: token,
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
