import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import type {
  DeviceErrorContext,
  DeviceErrorListResult,
  DeviceErrorSummaryRow,
} from '../../../core/models/device-error.models';
import { AdminDeviceErrorsService } from '../../../core/services/admin-device-errors.service';
import { fmt } from '../../../shared/format';
import { Alert, EmptyState } from '../../../shared/ui';

export const DEVICE_ERROR_CONTEXT_LABELS: Readonly<Record<DeviceErrorContext, string>> = {
  CAMERA_START: 'Abrir la cámara',
  CAMERA_PLAY: 'Mostrar el video',
  CAMERA_SWITCH: 'Cambiar de cámara',
  QR_DECODER: 'Lector de QR',
  QR_DECODE_TIMEOUT: 'No leyó el QR a tiempo',
  IMAGE_DECODE: 'Leer QR desde una foto',
  UNSUPPORTED_BROWSER: 'Navegador sin soporte',
};

const LOAD_ERROR = 'No se pudo completar la acción. Inténtalo de nuevo.';

/** Errores de cámara de los estudiantes, agrupados por navegador, para saber qué arreglar primero. */
@Component({
  selector: 'app-admin-device-errors',
  imports: [ReactiveFormsModule, Alert, EmptyState],
  templateUrl: './admin-device-errors.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminDeviceErrors {
  readonly fmt = fmt;
  readonly contextOptions = Object.entries(DEVICE_ERROR_CONTEXT_LABELS).map(([value, label]) => ({ value, label }));

  private readonly api = inject(AdminDeviceErrorsService);
  private readonly fb = inject(FormBuilder);

  readonly summary = signal<DeviceErrorSummaryRow[] | null>(null);
  readonly result = signal<DeviceErrorListResult | null>(null);
  readonly error = signal<string | null>(null);
  readonly form = this.fb.nonNullable.group({
    context: [''],
    browserFamily: [''],
    studentEmail: [''],
    dateFrom: [''],
    dateTo: [''],
  });

  constructor() {
    void this.load();
  }

  contextLabel(context: DeviceErrorContext): string {
    return DEVICE_ERROR_CONTEXT_LABELS[context] ?? context;
  }

  async load(): Promise<void> {
    this.error.set(null);

    try {
      const raw = this.form.getRawValue();
      const filters = Object.fromEntries(Object.entries(raw).filter(([, value]) => !!value.trim()));
      const dates = Object.fromEntries(Object.entries(filters).filter(([key]) => key.startsWith('date')));
      const [summary, list] = await Promise.all([this.api.summary(dates), this.api.list(filters)]);

      this.summary.set(summary);
      this.result.set(list);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : LOAD_ERROR);
    }
  }
}
