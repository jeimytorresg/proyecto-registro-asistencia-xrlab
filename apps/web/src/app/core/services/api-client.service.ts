import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { apiErrorMessageFromBlob, toApiRequestError } from '../http/api-errors';
import { apiUrl } from '../http/api-url';
import type { ApiResponse } from '../models/auth.models';

const DEFAULT_ERROR = 'No se pudo completar la solicitud. Inténtalo de nuevo.';

/** Llamadas a la API de XRLAB. El `authInterceptor` agrega el access token y renueva la sesión si hace falta. */
@Injectable({
  providedIn: 'root',
})
export class ApiClientService {
  private readonly http = inject(HttpClient);

  async get<T>(path: string): Promise<ApiResponse<T>> {
    try {
      return await firstValueFrom(this.http.get<ApiResponse<T>>(apiUrl(path)));
    } catch (error) {
      throw toApiRequestError(error, DEFAULT_ERROR);
    }
  }

  async post<TResponse, TBody extends object>(
    path: string,
    body: TBody,
    options: { timeoutMs?: number } = {},
  ): Promise<ApiResponse<TResponse>> {
    try {
      const request = this.http.post<ApiResponse<TResponse>>(apiUrl(path), body);

      return await firstValueFrom(
        options.timeoutMs ? request.pipe(timeout(options.timeoutMs)) : request,
      );
    } catch (error) {
      throw toApiRequestError(error, DEFAULT_ERROR);
    }
  }

  /** Descarga un archivo (p. ej. el Excel de asistencias), que la API envía sin el envelope. */
  async getBlob(path: string, params: Record<string, string> = {}): Promise<Blob> {
    try {
      return await firstValueFrom(this.http.get(apiUrl(path), { params, responseType: 'blob' }));
    } catch (error) {
      throw new Error(await apiErrorMessageFromBlob(error, 'No se pudo descargar el archivo.'));
    }
  }
}
