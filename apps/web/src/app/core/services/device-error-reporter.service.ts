import { inject, Injectable } from '@angular/core';
import { browserEnvironment, collectDeviceInfo, type DeviceEnvironment } from '../device/device-info';
import type { DeviceClientInfo, DeviceErrorContext, DeviceErrorReport } from '../models/device-error.models';
import { ApiClientService } from './api-client.service';

/** Máximo de reportes por carga de página: si la cámara falla en bucle, no se inunda la API. */
const MAX_REPORTS_PER_PAGE = 5;
const MAX_MESSAGE_LENGTH = 1000;

export type DeviceErrorExtras = Partial<
  Pick<DeviceClientInfo, 'permissionState' | 'cameraLabel' | 'cameraCount' | 'videoSettings'>
>;

/**
 * Envía a la API los errores de cámara y escaneo del estudiante, para saber en qué celulares y navegadores falla.
 * Es telemetría: nunca bloquea ni muestra errores a quien usa la app.
 */
@Injectable({
  providedIn: 'root',
})
export class DeviceErrorReporterService {
  private readonly api = inject(ApiClientService);
  private readonly sent = new Set<string>();
  private environment: () => DeviceEnvironment = browserEnvironment;

  /** Solo para tests: reemplaza `navigator`/`window`. */
  useEnvironment(environment: () => DeviceEnvironment): void {
    this.environment = environment;
  }

  report(context: DeviceErrorContext, error: unknown, extras: DeviceErrorExtras = {}): void {
    const { name, message } = describeError(error);
    const key = `${context}:${name}`;

    if (this.sent.has(key) || this.sent.size >= MAX_REPORTS_PER_PAGE) {
      return;
    }

    this.sent.add(key);

    const body: DeviceErrorReport = {
      context,
      errorName: name,
      errorMessage: message,
      occurredAt: new Date().toISOString(),
      client: { ...collectDeviceInfo(this.environment()), ...extras },
    };

    // Si el envío falla (sin conexión, sesión vencida) se descarta a propósito: el estudiante ya está viendo
    // el error de la cámara y un segundo aviso no le sirve.
    this.api.post<{ stored: boolean }, DeviceErrorReport>('/telemetry/device-errors', body).catch(() => undefined);
  }
}

/** Nombre y mensaje de cualquier cosa que se haya lanzado (DOMException, Error, `false` de zxing, texto). */
export function describeError(error: unknown): { name: string; message?: string } {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const candidate = error as { name?: unknown; message?: unknown };
    const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name : 'Error';
    const message = typeof candidate.message === 'string' ? candidate.message : undefined;

    return { name: name.slice(0, 100), message: message?.slice(0, MAX_MESSAGE_LENGTH) || undefined };
  }

  if (typeof error === 'string') {
    return { name: 'Error', message: error.slice(0, MAX_MESSAGE_LENGTH) || undefined };
  }

  return { name: error === false ? 'PLAY_BLOCKED' : 'UNKNOWN' };
}
