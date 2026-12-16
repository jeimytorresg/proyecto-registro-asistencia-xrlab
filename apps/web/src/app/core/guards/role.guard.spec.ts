import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  provideRouter,
  Router,
  type RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import type { AuthSession, UserRole } from '../models/auth.models';
import { AuthService, SessionExpiredError } from '../services/auth.service';
import { KioskLockStore } from '../services/kiosk-lock.store';
import { roleGuard } from './role.guard';

const REQUESTED_URL = '/admin/dashboard';

function sessionFor(role: UserRole): AuthSession {
  return {
    uid: '11111111-1111-4111-8111-111111111111',
    email: 'ada@xrlab.test',
    role,
    profile: {
      id: '11111111-1111-4111-8111-111111111111',
      firebaseUid: 'legacy-uid',
      email: 'ada@xrlab.test',
      role,
      firstName: 'Ada',
      lastName: 'Lovelace',
      active: true,
      lastLoginAt: null,
    },
  };
}

describe('roleGuard', () => {
  const cachedSession = signal<AuthSession | null>(null);
  const refreshSession = vi.fn<() => Promise<AuthSession | null>>();
  let deviceLocked = false;

  beforeEach(() => {
    cachedSession.set(null);
    refreshSession.mockReset();
    deviceLocked = false;

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            waitUntilReady: () => Promise.resolve(),
            refreshSession,
            session: cachedSession,
          },
        },
        { provide: KioskLockStore, useValue: { isLocked: () => deviceLocked } },
      ],
    });
  });

  async function run(roles: readonly UserRole[], url = REQUESTED_URL): Promise<unknown> {
    const state = { url } as RouterStateSnapshot;

    return TestBed.runInInjectionContext(() =>
      roleGuard(roles)({} as ActivatedRouteSnapshot, state),
    );
  }

  function redirectOf(result: unknown): string {
    expect(result).toBeInstanceOf(UrlTree);

    return TestBed.inject(Router).serializeUrl(result as UrlTree);
  }

  it('deja pasar un rol permitido', async () => {
    refreshSession.mockResolvedValue(sessionFor('ADMIN'));

    await expect(run(['ADMIN'])).resolves.toBe(true);
  });

  it('sin sesión manda al login con la ruta pedida', async () => {
    refreshSession.mockResolvedValue(null);

    expect(redirectOf(await run(['ADMIN']))).toBe('/login?returnUrl=%2Fadmin%2Fdashboard');
  });

  it('con un rol no permitido manda a la página de error', async () => {
    refreshSession.mockResolvedValue(sessionFor('STUDENT'));

    expect(redirectOf(await run(['ADMIN']))).toBe(
      '/error?code=ROLE_FORBIDDEN&returnUrl=%2Fadmin%2Fdashboard',
    );
  });

  it('si el backend rechazó la sesión manda al login', async () => {
    refreshSession.mockRejectedValue(new SessionExpiredError());

    expect(redirectOf(await run(['ADMIN']))).toBe('/login?returnUrl=%2Fadmin%2Fdashboard');
  });

  it('si el perfil ya no tiene acceso (403) manda al login', async () => {
    cachedSession.set(sessionFor('ADMIN'));
    refreshSession.mockRejectedValue(new HttpErrorResponse({ status: 403 }));

    expect(redirectOf(await run(['ADMIN']))).toBe('/login?returnUrl=%2Fadmin%2Fdashboard');
  });

  it('ante una falla de red usa la sesión ya validada en lugar de cerrar la sesión', async () => {
    cachedSession.set(sessionFor('TEACHER'));
    refreshSession.mockRejectedValue(new HttpErrorResponse({ status: 0 }));

    await expect(run(['ADMIN', 'TEACHER'])).resolves.toBe(true);
  });

  it('ante una falla de red sigue aplicando la regla de rol a la sesión guardada', async () => {
    cachedSession.set(sessionFor('STUDENT'));
    refreshSession.mockRejectedValue(new HttpErrorResponse({ status: 503 }));

    expect(redirectOf(await run(['ADMIN']))).toBe(
      '/error?code=ROLE_FORBIDDEN&returnUrl=%2Fadmin%2Fdashboard',
    );
  });

  it('ante una falla de red sin sesión previa muestra el error de conexión', async () => {
    refreshSession.mockRejectedValue(new HttpErrorResponse({ status: 503 }));

    expect(redirectOf(await run(['ADMIN']))).toBe(
      '/error?code=NETWORK&returnUrl=%2Fadmin%2Fdashboard',
    );
  });

  describe('dispositivo bloqueado como kiosko', () => {
    beforeEach(() => {
      deviceLocked = true;
    });

    it('devuelve al kiosko a un docente que intenta entrar al panel', async () => {
      refreshSession.mockResolvedValue(sessionFor('TEACHER'));

      expect(redirectOf(await run(['ADMIN', 'TEACHER']))).toBe('/kiosk');
    });

    it('deja abrir el kiosko', async () => {
      refreshSession.mockResolvedValue(sessionFor('ADMIN'));

      await expect(run(['ADMIN', 'TEACHER'], '/kiosk?codigo=XR-KIOSK-02')).resolves.toBe(true);
    });

    it('no afecta a un estudiante', async () => {
      refreshSession.mockResolvedValue(sessionFor('STUDENT'));

      await expect(run(['STUDENT'], '/student')).resolves.toBe(true);
    });
  });
});
