import { environment } from '../../../environments/environment';

/** Endpoints de auth que se llaman sin access token (o con el refresh token en el body). */
const PUBLIC_AUTH_PATHS: ReadonlySet<string> = new Set([
  '/auth/access-status',
  '/auth/first-access',
  '/auth/login',
  '/auth/refresh',
  '/auth/logout',
  '/auth/set-password',
]);

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  return `${environment.apiBaseUrl}${normalizedPath}`;
}

/** Indica si la petición va a la API de XRLAB y necesita el `Authorization: Bearer`. */
export function requiresAccessToken(url: string): boolean {
  const base = environment.apiBaseUrl;

  if (!url.startsWith(`${base}/`)) {
    return false;
  }

  const path = url.slice(base.length).split('?')[0];

  return !PUBLIC_AUTH_PATHS.has(path);
}
