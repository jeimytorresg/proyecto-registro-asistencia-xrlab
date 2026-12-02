import { HttpErrorResponse } from '@angular/common/http';

export const OFFLINE_MESSAGE = 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.';
export const SERVER_ERROR_MESSAGE = 'Tuvimos un problema de nuestro lado. Inténtalo de nuevo en unos minutos.';

interface ErrorEnvelope {
  error?: { message?: unknown };
  message?: unknown;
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
