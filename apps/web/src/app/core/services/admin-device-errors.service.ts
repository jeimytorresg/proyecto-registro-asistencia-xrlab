import { inject, Injectable } from '@angular/core';
import type { ApiResponse } from '../models/auth.models';
import type { DeviceErrorListResult, DeviceErrorSummaryRow } from '../models/device-error.models';
import { ApiClientService } from './api-client.service';

/** Errores de cámara reportados por los estudiantes (solo ADMIN). */
@Injectable({
  providedIn: 'root',
})
export class AdminDeviceErrorsService {
  private readonly api = inject(ApiClientService);

  async list(params: Record<string, string> = {}): Promise<DeviceErrorListResult> {
    return unwrap(await this.api.get<DeviceErrorListResult>(withQuery('/admin/device-errors', params)));
  }

  async summary(params: Record<string, string> = {}): Promise<DeviceErrorSummaryRow[]> {
    return unwrap(await this.api.get<DeviceErrorSummaryRow[]>(withQuery('/admin/device-errors/summary', params)));
  }
}

function withQuery(path: string, params: Record<string, string>): string {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== '')).toString();

  return query ? `${path}?${query}` : path;
}

function unwrap<T>(response: ApiResponse<T>): T {
  if (!response.ok) {
    throw new Error(response.error.message);
  }

  return response.data;
}
