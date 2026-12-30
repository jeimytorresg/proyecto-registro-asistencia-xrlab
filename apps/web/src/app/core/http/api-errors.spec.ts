import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';
import {
  ApiRequestError,
  apiErrorCode,
  apiErrorMessage,
  OFFLINE_MESSAGE,
  SERVER_ERROR_MESSAGE,
  toApiRequestError,
} from './api-errors';

const httpError = (status: number, body: unknown): HttpErrorResponse =>
  new HttpErrorResponse({ status, error: body });

describe('api-errors', () => {
  it('toApiRequestError conserva mensaje, código y estado del envelope', () => {
    const error = toApiRequestError(
      httpError(409, { ok: false, error: { code: 'SCHEDULE_REQUIRED', message: 'Declara tu horario.' } }),
      'fallback',
    );

    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('Declara tu horario.');
    expect(error.code).toBe('SCHEDULE_REQUIRED');
    expect(error.status).toBe(409);
  });

  it('toApiRequestError sin conexión usa el mensaje de red y sin código', () => {
    const error = toApiRequestError(httpError(0, null), 'fallback');

    expect(error.message).toBe(OFFLINE_MESSAGE);
    expect(error.code).toBeNull();
    expect(error.status).toBe(0);
  });

  it('una respuesta que nunca llegó se explica como falta de conexión', () => {
    expect(toApiRequestError(new TimeoutError(), 'fallback').message).toBe(OFFLINE_MESSAGE);
  });

  it('toApiRequestError con un error que no es HTTP usa su mensaje', () => {
    const error = toApiRequestError(new Error('falló'), 'fallback');

    expect(error.message).toBe('falló');
    expect(error.status).toBe(0);
  });

  it('apiErrorCode lee el código de ApiRequestError, de HttpErrorResponse o devuelve null', () => {
    expect(apiErrorCode(new ApiRequestError('m', 'X', 400))).toBe('X');
    expect(apiErrorCode(httpError(400, { code: 'TOP_LEVEL' }))).toBe('TOP_LEVEL');
    expect(apiErrorCode(httpError(400, { error: { code: '  ' } }))).toBeNull();
    expect(apiErrorCode(httpError(400, 'texto'))).toBeNull();
    expect(apiErrorCode(new Error('x'))).toBeNull();
  });

  it('apiErrorMessage oculta el detalle de un 5xx', () => {
    expect(apiErrorMessage(httpError(500, { error: { message: 'stack' } }), 'f')).toBe(SERVER_ERROR_MESSAGE);
  });
});
