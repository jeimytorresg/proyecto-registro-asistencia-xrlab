import { HttpErrorResponse, type HttpInterceptorFn, type HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { requiresAccessToken } from './api-url';

/**
 * Agrega el access token a las llamadas a la API. Si el backend responde 401 (token vencido o revocado),
 * renueva la sesión y reintenta la petición una sola vez.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!requiresAccessToken(req.url)) {
    return next(req);
  }

  const auth = inject(AuthService);

  return from(auth.getAccessToken()).pipe(
    switchMap((token) =>
      next(withBearer(req, token)).pipe(
        catchError((error: unknown) => {
          if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
            return throwError(() => error);
          }

          return from(auth.getAccessToken({ rejected: token })).pipe(
            switchMap((freshToken) => next(withBearer(req, freshToken))),
          );
        }),
      ),
    ),
  );
};

function withBearer<T>(req: HttpRequest<T>, token: string): HttpRequest<T> {
  return req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}
