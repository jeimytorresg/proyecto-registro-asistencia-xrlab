import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';

export const OFFLINE_MESSAGE = 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';
export const SERVER_ERROR_MESSAGE = 'Tuvimos un problema de nuestro lado. Inténtalo de nuevo en unos minutos.';

interface ErrorEnvelope {
  error?: { message?: unknown; code?: unknown };
  message?: unknown;
  code?: unknown;
}

/**
 * Error de una llamada a la API con el mensaje para mostrar y, si la API lo envió, el código
 * (p. ej. `SCHEDULE_REQUIRED`) para que la pantalla decida qué hacer.
 */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Convierte cualquier error de `HttpClient` en `ApiRequestError`, conservando el código de la API. */
export function toApiRequestError(error: unknown, fallback: string): ApiRequestError {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  const code = error instanceof HttpErrorResponse ? envelopeCode(error.error) : null;

  return new ApiRequestError(apiErrorMessage(error, fallback), code, status);
}

/** Código de error de la API (`error.code` del envelope), si lo hay. */
export function apiErrorCode(error: unknown): string | null {
  if (error instanceof ApiRequestError) {
    return error.code;
  }

  return error instanceof HttpErrorResponse ? envelopeCode(error.error) : null;
}

/** Mensaje para mostrar al usuario a partir del envelope `{ ok: false, error: { message } }` de la API. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) {
      return OFFLINE_MESSAGE;
    }

    // El detalle de un 5xx no le sirve a quien usa la app; el servidor ya lo registra.
    if (error.status >= 500) {
      return SERVER_ERROR_MESSAGE;
    }

    return envelopeMessage(error.error) ?? fallback;
  }

  if (error instanceof TimeoutError) {
    return OFFLINE_MESSAGE;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

/** Igual que `apiErrorMessage`, para respuestas pedidas como `Blob` (el cuerpo del error también llega como Blob). */
export async function apiErrorMessageFromBlob(error: unknown, fallback: string): Promise<string> {
  if (error instanceof HttpErrorResponse && error.error instanceof Blob && error.status < 500) {
    try {
      return envelopeMessage(JSON.parse(await error.error.text())) ?? fallback;
    } catch {
      return fallback;
    }
  }

  return apiErrorMessage(error, fallback);
}

export function isSessionRejected(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    (error.status === 400 || error.status === 401 || error.status === 403)
  );
}

function envelopeMessage(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }

  const envelope = body as ErrorEnvelope;
  const message = envelope.error?.message ?? envelope.message;

  return typeof message === 'string' && message.trim() ? message : null;
}

function envelopeCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }

  const envelope = body as ErrorEnvelope;
  const code = envelope.error?.code ?? envelope.code;

  return typeof code === 'string' && code.trim() ? code : null;
}
