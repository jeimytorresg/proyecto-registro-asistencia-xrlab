import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { authInterceptor } from '../http/auth.interceptor';
import type { SessionTokens, UserProfile } from '../models/auth.models';
import { AuthService, SessionExpiredError } from './auth.service';

const API = environment.apiBaseUrl;

const PROFILE: UserProfile = {
  id: '11111111-1111-4111-8111-111111111111',
  firebaseUid: 'legacy-uid',
  email: 'admin@xrlab.test',
  role: 'ADMIN',
  firstName: 'Ada',
  lastName: 'Admin',
  active: true,
  lastLoginAt: null,
};

function issued(n: number): SessionTokens {
  return { accessToken: `access-${n}`, expiresIn: 900, user: PROFILE };
}

function ok<T>(data: T, message = 'OK') {
  return { ok: true, data, message, requestId: 'req-1' };
}

function apiError(code: string, message: string) {
  return { ok: false, error: { code, message, requestId: 'req-1' } };
}

const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe('AuthService', () => {
  let http: HttpTestingController;
  let router: { navigate: ReturnType<typeof vi.fn>; url: string };

  function setup(): AuthService {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: Router, useValue: router },
      ],
    });
    http = TestBed.inject(HttpTestingController);

    return TestBed.inject(AuthService);
  }

  async function loginAs(auth: AuthService, tokens = issued(1)): Promise<void> {
    const pending = auth.login('admin@xrlab.test', 'secreto');
    http.expectOne(`${API}/auth/login`).flush(ok(tokens));
    await pending;
  }

  async function startAnonymous(auth: AuthService): Promise<void> {
    const ready = auth.waitUntilReady();
    (await expectRefresh()).flush(apiError('AUTH_INVALID_TOKEN', 'Sin sesión.'), UNAUTHORIZED);
    await ready;
  }

  async function expectRefresh(): Promise<TestRequest> {
    await flushMicrotasks();
    return http.expectOne(`${API}/auth/refresh`);
  }

  async function expectLogout(): Promise<TestRequest> {
    await flushMicrotasks();
    return http.expectOne(`${API}/auth/logout`);
  }

  beforeEach(() => {
    router = { navigate: vi.fn().mockResolvedValue(true), url: '/admin/dashboard' };
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  describe('login', () => {
    it('envía el correo sin espacios con la cookie de sesión y arma la sesión desde el perfil', async () => {
      const auth = setup();

      const pending = auth.login('  admin@xrlab.test ', 'secreto');
      const req = http.expectOne(`${API}/auth/login`);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ email: 'admin@xrlab.test', password: 'secreto' });
      expect(req.request.withCredentials).toBe(true);
      expect(req.request.headers.has('Authorization')).toBe(false);
      req.flush(ok(issued(1)));

      const session = await pending;

      expect(session).toEqual({
        uid: PROFILE.id,
        email: PROFILE.email,
        role: 'ADMIN',
        profile: PROFILE,
      });
      expect(auth.state().status).toBe('authenticated');
      expect(auth.role()).toBe('ADMIN');
      await expect(auth.getAccessToken()).resolves.toBe('access-1');
    });

    it('con credenciales inválidas muestra el mensaje del backend', async () => {
      const auth = setup();

      const pending = auth.login('admin@xrlab.test', 'mala');
      http
        .expectOne(`${API}/auth/login`)
        .flush(
          apiError('AUTH_INVALID_CREDENTIALS', 'Correo o contraseña incorrectos.'),
          UNAUTHORIZED,
        );

      await expect(pending).rejects.toThrow('Correo o contraseña incorrectos.');
      expect(auth.state()).toEqual({
        status: 'error',
        session: null,
        error: 'Correo o contraseña incorrectos.',
      });
    });

    it('sin conexión con la API muestra un mensaje propio', async () => {
      const auth = setup();

      const pending = auth.login('admin@xrlab.test', 'secreto');
      http.expectOne(`${API}/auth/login`).error(new ProgressEvent('error'), { status: 0 });

      await expect(pending).rejects.toThrow(
        'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
      );
    });
  });

  describe('getAccessToken', () => {
    it('devuelve el token en memoria sin llamar a la API mientras esté vigente', async () => {
      const auth = setup();
      await loginAs(auth);

      await expect(auth.getAccessToken()).resolves.toBe('access-1');
    });

    it('renueva una sola vez con la cookie aunque lo pidan varias llamadas a la vez', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-11-25T12:00:00Z'));
      const auth = setup();
      await loginAs(auth);
      vi.setSystemTime(new Date('2026-11-25T12:20:00Z'));

      const first = auth.getAccessToken();
      const second = auth.getAccessToken();
      const req = await expectRefresh();
      expect(req.request.body).toEqual({});
      expect(req.request.withCredentials).toBe(true);
      req.flush(ok(issued(2)));

      await expect(first).resolves.toBe('access-2');
      await expect(second).resolves.toBe('access-2');
    });

    it('con varias pestañas abiertas renueva dentro de un bloqueo compartido', async () => {
      const request = vi.fn((_name: string, task: () => Promise<unknown>) => task());
      vi.stubGlobal('navigator', { ...navigator, locks: { request } });
      const auth = setup();

      try {
        auth.waitUntilReady();
        (await expectRefresh()).flush(ok(issued(1)));
        await auth.waitUntilReady();
      } finally {
        vi.unstubAllGlobals();
      }

      expect(request).toHaveBeenCalledWith('xrlab.sessionRenewal', expect.any(Function));
      expect(auth.isAuthenticated()).toBe(true);
    });

    it('renueva si el backend rechazó el token actual', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.getAccessToken({ rejected: 'access-1' });
      (await expectRefresh()).flush(ok(issued(2)));

      await expect(pending).resolves.toBe('access-2');
    });

    it('no renueva otra vez si el token rechazado ya fue reemplazado', async () => {
      const auth = setup();
      await loginAs(auth, issued(2));

      await expect(auth.getAccessToken({ rejected: 'access-1' })).resolves.toBe('access-2');
    });

    it('sin sesión lanza SessionExpiredError sin llamar a la API', async () => {
      const auth = setup();
      await startAnonymous(auth);

      await expect(auth.getAccessToken()).rejects.toBeInstanceOf(SessionExpiredError);
    });

    it('si el refresh se rechaza borra la sesión y manda al login con la ruta actual', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.getAccessToken({ rejected: 'access-1' });
      (await expectRefresh()).flush(
        apiError('AUTH_INVALID_TOKEN', 'La sesión no es válida o expiró.'),
        UNAUTHORIZED,
      );

      await expect(pending).rejects.toBeInstanceOf(SessionExpiredError);
      expect(auth.state().status).toBe('anonymous');
      expect(router.navigate).toHaveBeenCalledWith(['/login'], {
        queryParams: { returnUrl: '/admin/dashboard' },
      });
    });

    it('si el refresh falla por la red conserva la sesión para reintentar', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.getAccessToken({ rejected: 'access-1' });
      (await expectRefresh()).error(new ProgressEvent('error'), { status: 0 });

      await expect(pending).rejects.toThrow(
        'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
      );
      await expect(pending).rejects.not.toBeInstanceOf(SessionExpiredError);
      expect(auth.state().status).toBe('authenticated');
    });
  });

  describe('waitUntilReady', () => {
    it('restaura la sesión con la cookie al abrir la app en una pestaña nueva', async () => {
      const auth = setup();

      const ready = auth.waitUntilReady();
      const req = await expectRefresh();
      expect(req.request.body).toEqual({});
      expect(req.request.withCredentials).toBe(true);
      req.flush(ok(issued(2)));
      await ready;

      expect(auth.state().status).toBe('authenticated');
      expect(auth.session()?.email).toBe(PROFILE.email);
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('sin cookie válida queda anónimo sin redirigir (lo hace el guard)', async () => {
      const auth = setup();

      await startAnonymous(auth);

      expect(auth.state().status).toBe('anonymous');
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('si la API no responde queda en error para que el guard muestre el aviso de red', async () => {
      const auth = setup();

      const ready = auth.waitUntilReady();
      (await expectRefresh()).error(new ProgressEvent('error'), { status: 0 });
      await ready;

      expect(auth.state().status).toBe('error');
    });

    it('restaura una sola vez aunque se llame varias veces', async () => {
      const auth = setup();

      const first = auth.waitUntilReady();
      const second = auth.waitUntilReady();
      (await expectRefresh()).flush(ok(issued(2)));

      await Promise.all([first, second]);
      expect(auth.state().status).toBe('authenticated');
    });
  });

  describe('logout', () => {
    it('borra la sesión local, revoca la cookie en la API y después va al login', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.logout();
      expect(auth.state().status).toBe('anonymous');
      const req = await expectLogout();
      expect(req.request.body).toEqual({});
      expect(req.request.withCredentials).toBe(true);
      expect(router.navigate).not.toHaveBeenCalled();
      req.flush(ok(null));
      await pending;

      expect(router.navigate).toHaveBeenCalledWith(['/login']);
      await expect(auth.getAccessToken()).rejects.toBeInstanceOf(SessionExpiredError);
    });

    it('va al login aunque la revocación falle por la red', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.logout();
      (await expectLogout()).error(new ProgressEvent('error'), { status: 0 });
      await pending;

      expect(auth.state().status).toBe('anonymous');
      expect(router.navigate).toHaveBeenCalledWith(['/login']);
    });

    it('descarta una renovación que termina después del logout y vuelve a revocar', async () => {
      const auth = setup();
      await loginAs(auth);

      const renewal = auth.getAccessToken({ rejected: 'access-1' });
      const refreshReq = await expectRefresh();
      const loggingOut = auth.logout();
      (await expectLogout()).flush(ok(null));
      await loggingOut;

      refreshReq.flush(ok(issued(2)));

      await expect(renewal).rejects.toBeInstanceOf(SessionExpiredError);
      expect(auth.state().status).toBe('anonymous');
      (await expectLogout()).flush(ok(null));
    });

    it('un login que termina después del logout no abre sesión y revoca la cookie emitida', async () => {
      const auth = setup();

      const pending = auth.login('admin@xrlab.test', 'secreto');
      const loginReq = http.expectOne(`${API}/auth/login`);
      const loggingOut = auth.logout();
      (await expectLogout()).flush(ok(null));
      await loggingOut;
      loginReq.flush(ok(issued(1)));

      await expect(pending).rejects.toBeInstanceOf(SessionExpiredError);
      expect(auth.state().status).toBe('anonymous');
      (await expectLogout()).flush(ok(null));
    });

    it('un login anterior que falla tarde no borra la sesión del login más reciente', async () => {
      const auth = setup();

      const first = auth.login('admin@xrlab.test', 'vieja');
      const second = auth.login('admin@xrlab.test', 'secreto');
      const [firstReq, secondReq] = http.match(`${API}/auth/login`);
      secondReq.flush(ok(issued(2)));
      await second;
      firstReq.flush(
        apiError('AUTH_INVALID_CREDENTIALS', 'Correo o contraseña incorrectos.'),
        UNAUTHORIZED,
      );

      await expect(first).rejects.toBeInstanceOf(SessionExpiredError);
      expect(auth.state().status).toBe('authenticated');
      await expect(auth.getAccessToken()).resolves.toBe('access-2');
    });
  });

  describe('refreshSession', () => {
    it('valida la sesión contra el backend con el access token', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.refreshSession();
      await flushMicrotasks();
      const req = http.expectOne(`${API}/auth/session-check`);
      expect(req.request.headers.get('Authorization')).toBe('Bearer access-1');
      const fresh = {
        uid: PROFILE.id,
        email: PROFILE.email,
        role: 'TEACHER',
        profile: { ...PROFILE, role: 'TEACHER' },
      };
      req.flush(ok(fresh));

      await expect(pending).resolves.toEqual(fresh);
      expect(auth.role()).toBe('TEACHER');
    });

    it('sin sesión devuelve null sin llamar a la API', async () => {
      const auth = setup();
      await startAnonymous(auth);

      await expect(auth.refreshSession()).resolves.toBeNull();
      expect(auth.state().status).toBe('anonymous');
    });

    it('no revive la sesión si hubo un logout mientras esperaba la respuesta', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.refreshSession();
      await flushMicrotasks();
      const checkReq = http.expectOne(`${API}/auth/session-check`);
      const loggingOut = auth.logout();
      (await expectLogout()).flush(ok(null));
      await loggingOut;
      checkReq.flush(
        ok({ uid: PROFILE.id, email: PROFILE.email, role: 'ADMIN', profile: PROFILE }),
      );

      await expect(pending).resolves.toBeNull();
      expect(auth.state().status).toBe('anonymous');
      expect(auth.isAuthenticated()).toBe(false);
    });
  });

  describe('verifyPassword', () => {
    it('envía la contraseña con el access token de la sesión', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.verifyPassword('secreto');
      await flushMicrotasks();
      const req = http.expectOne(`${API}/auth/verify-password`);
      expect(req.request.body).toEqual({ password: 'secreto' });
      expect(req.request.headers.get('Authorization')).toBe('Bearer access-1');
      req.flush(ok({ verified: true }));

      await expect(pending).resolves.toBeUndefined();
    });

    it('con la contraseña incorrecta propaga el mensaje sin renovar la sesión', async () => {
      const auth = setup();
      await loginAs(auth);

      const pending = auth.verifyPassword('mala');
      await flushMicrotasks();
      http
        .expectOne(`${API}/auth/verify-password`)
        .flush(apiError('INVALID_PASSWORD', 'La contraseña no es correcta.'), {
          status: 400,
          statusText: 'Bad Request',
        });

      await expect(pending).rejects.toThrow('La contraseña no es correcta.');
      expect(auth.state().status).toBe('authenticated');
    });
  });

  describe('primer ingreso', () => {
    it('getAccessStatus consulta sin token si el correo debe crear su contraseña', async () => {
      const auth = setup();

      const pending = auth.getAccessStatus('  nueva@xrlab.test ');
      await flushMicrotasks();
      const req = http.expectOne(`${API}/auth/access-status`);
      expect(req.request.body).toEqual({ email: 'nueva@xrlab.test' });
      expect(req.request.headers.has('Authorization')).toBe(false);
      req.flush(ok({ status: 'FIRST_ACCESS' }));

      await expect(pending).resolves.toBe('FIRST_ACCESS');
    });

    it('completeFirstAccess envía la contraseña con su confirmación y propaga el error', async () => {
      const auth = setup();

      const pending = auth.completeFirstAccess('nueva@xrlab.test', 'Clave.Nueva1', 'Clave.Nueva1');
      await flushMicrotasks();
      const req = http.expectOne(`${API}/auth/first-access`);
      expect(req.request.body).toEqual({
        email: 'nueva@xrlab.test',
        password: 'Clave.Nueva1',
        passwordConfirmation: 'Clave.Nueva1',
      });
      expect(req.request.headers.has('Authorization')).toBe(false);
      req.flush(apiError('FIRST_ACCESS_UNAVAILABLE', 'Esta cuenta no está habilitada.'), {
        status: 409,
        statusText: 'Conflict',
      });

      await expect(pending).rejects.toThrow('Esta cuenta no está habilitada.');
    });
  });

  describe('contraseñas', () => {
    it('setPassword envía el token del enlace y propaga el error del backend', async () => {
      const auth = setup();

      const pending = auth.setPassword('token-del-enlace-xxxxxxxxxx', 'NuevaClave2026');
      const req = http.expectOne(`${API}/auth/set-password`);
      expect(req.request.body).toEqual({
        token: 'token-del-enlace-xxxxxxxxxx',
        password: 'NuevaClave2026',
      });
      req.flush(apiError('AUTH_TOKEN_INVALID', 'El enlace no es válido o ya expiró.'), {
        status: 400,
        statusText: 'Bad Request',
      });

      await expect(pending).rejects.toThrow('El enlace no es válido o ya expiró.');
    });
  });
});
