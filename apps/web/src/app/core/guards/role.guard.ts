import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { isSessionRejected } from '../http/api-errors';
import type { AuthSession, UserRole } from '../models/auth.models';
import { AuthService, SessionExpiredError } from '../services/auth.service';
import { KioskLockStore } from '../services/kiosk-lock.store';

const KIOSK_PATH = '/kiosk';

function isKioskStaff(session: AuthSession): boolean {
  return session.role === 'ADMIN' || session.role === 'TEACHER';
}

/** Resultado de validar la sesión: `NETWORK` si el backend no se pudo consultar y no hay sesión previa. */
type SessionCheck = AuthSession | null | 'NETWORK';

/**
 * Valida la sesión contra el backend. Si el backend la rechaza, no hay sesión. Si falla la red o el
 * servidor (p. ej. Render despertando), se usa la sesión ya validada antes en vez de mandar al login:
 * la API igual exige el token en cada llamada.
 */
async function checkSession(auth: AuthService): Promise<SessionCheck> {
  try {
    return await auth.refreshSession();
  } catch (error) {
    if (error instanceof SessionExpiredError || isSessionRejected(error)) {
      return null;
    }

    return auth.session() ?? 'NETWORK';
  }
}

export function roleGuard(allowedRoles: readonly UserRole[]): CanActivateFn {
  return async (_route, state) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const kioskLock = inject(KioskLockStore);

    await auth.waitUntilReady();

    const session = await checkSession(auth);

    if (session === 'NETWORK') {
      return router.createUrlTree(['/error'], {
        queryParams: { code: 'NETWORK', returnUrl: state.url },
      });
    }

    if (!session) {
      return router.createUrlTree(['/login'], {
        queryParams: {
          returnUrl: state.url,
        },
      });
    }

    if (isKioskStaff(session) && kioskLock.isLocked() && !state.url.startsWith(KIOSK_PATH)) {
      return router.createUrlTree([KIOSK_PATH]);
    }

    if (!allowedRoles.includes(session.role)) {
      return router.createUrlTree(['/error'], {
        queryParams: {
          code: 'ROLE_FORBIDDEN',
          returnUrl: state.url,
        },
      });
    }

    return true;
  };
}
