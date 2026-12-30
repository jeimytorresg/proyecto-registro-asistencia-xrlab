import type { Request, Response } from 'express';
import { ApiError } from '../common/api-error';
import type { AuthService, SessionTokens } from './auth.service';
import { AuthController } from './auth.controller';
import type { FirstAccessService } from './first-access.service';
import type { AuthenticatedUser } from './jwt-auth.guard';
import type { PasswordLinkService } from './password-link.service';
import type { RefreshCookie } from './refresh-cookie';

const tokens = { accessToken: 'acc', refreshToken: 'ref', expiresIn: 900, user: { id: 'u-1' } } as unknown as SessionTokens;
const sessionBody = { accessToken: 'acc', expiresIn: 900, user: { id: 'u-1' } };
const response = {} as Response;

function requestWithCookie(cookieToken: string | null): Request {
  return { cookieToken } as unknown as Request;
}

const user: AuthenticatedUser = {
  id: 'u-1',
  email: 'ana@xrlab.test',
  role: 'STUDENT',
  profile: {
    id: 'u-1',
    firebaseUid: 'fb-1',
    email: 'ana@xrlab.test',
    role: 'STUDENT',
    firstName: 'Ana',
    lastName: 'Pérez',
    active: true,
    lastLoginAt: null,
  },
};

function buildController() {
  const auth = {
    login: jest.fn().mockResolvedValue(tokens),
    refresh: jest.fn().mockResolvedValue(tokens),
    logout: jest.fn().mockResolvedValue(undefined),
    verifyCurrentPassword: jest.fn().mockResolvedValue(undefined),
  };
  const firstAccess = {
    status: jest.fn().mockResolvedValue('FIRST_ACCESS'),
    complete: jest.fn().mockResolvedValue({ email: 'ana@xrlab.test' }),
  };
  const passwordLinks = {
    request: jest.fn().mockResolvedValue(undefined),
    complete: jest.fn().mockResolvedValue(undefined),
  };
  const cookies = {
    read: jest.fn((request: { cookieToken: string | null }) => request.cookieToken),
    write: jest.fn(),
    clear: jest.fn(),
  };
  const controller = new AuthController(
    auth as unknown as AuthService,
    firstAccess as unknown as FirstAccessService,
    passwordLinks as unknown as PasswordLinkService,
    cookies as unknown as RefreshCookie,
  );

  return { controller, auth, firstAccess, passwordLinks, cookies };
}

describe('AuthController', () => {
  it('login guarda el refresh token en la cookie y no lo devuelve en el body', async () => {
    const { controller, auth, cookies } = buildController();

    await expect(controller.login({ email: 'ana@xrlab.test', password: 'Secreta123' }, response)).resolves.toEqual(
      sessionBody,
    );
    expect(auth.login).toHaveBeenCalledWith('ana@xrlab.test', 'Secreta123');
    expect(cookies.write).toHaveBeenCalledWith(response, 'ref');
  });

  it('refresh usa la cookie antes que el body y rota la cookie', async () => {
    const { controller, auth, cookies } = buildController();

    await expect(
      controller.refresh({ refreshToken: 'del-body-123456789012' }, requestWithCookie('de-cookie'), response),
    ).resolves.toEqual(sessionBody);
    expect(auth.refresh).toHaveBeenCalledWith('de-cookie');
    expect(cookies.write).toHaveBeenCalledWith(response, 'ref');
  });

  it('refresh usa el refresh token del body si no hay cookie', async () => {
    const { controller, auth } = buildController();

    await controller.refresh({ refreshToken: 'del-body-123456789012' }, requestWithCookie(null), response);

    expect(auth.refresh).toHaveBeenCalledWith('del-body-123456789012');
  });

  it('refresh sin cookie ni body responde AUTH_INVALID_TOKEN y limpia la cookie', async () => {
    const { controller, auth, cookies } = buildController();

    await expect(controller.refresh(undefined, requestWithCookie(null), response)).rejects.toMatchObject({ code: 'AUTH_INVALID_TOKEN' });
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(cookies.clear).toHaveBeenCalledWith(response);
  });

  it('refresh rechazado limpia la cookie y propaga el error', async () => {
    const { controller, auth, cookies } = buildController();
    const rejection = new ApiError(401, 'AUTH_INVALID_TOKEN', 'expiró');
    auth.refresh.mockRejectedValueOnce(rejection);

    await expect(controller.refresh(undefined, requestWithCookie('vieja'), response)).rejects.toBe(rejection);
    expect(cookies.clear).toHaveBeenCalledWith(response);
    expect(cookies.write).not.toHaveBeenCalled();
  });

  it('una falla pasajera al renovar conserva la cookie para reintentar', async () => {
    const { controller, auth, cookies } = buildController();
    const outage = new Error('connection timeout');
    auth.refresh.mockRejectedValueOnce(outage);

    await expect(controller.refresh(undefined, requestWithCookie('vigente'), response)).rejects.toBe(outage);
    expect(cookies.clear).not.toHaveBeenCalled();
  });

  it('logout revoca el token de la cookie, la limpia y responde null', async () => {
    const { controller, auth, cookies } = buildController();

    await expect(controller.logout(undefined, requestWithCookie('de-cookie'), response)).resolves.toBeNull();
    expect(auth.logout).toHaveBeenCalledWith('de-cookie');
    expect(cookies.clear).toHaveBeenCalledWith(response);
  });

  it('logout usa el body si no hay cookie', async () => {
    const { controller, auth } = buildController();

    await controller.logout({ refreshToken: 'del-body-123456789012' }, requestWithCookie(null), response);

    expect(auth.logout).toHaveBeenCalledWith('del-body-123456789012');
  });

  it('logout sin token solo limpia la cookie', async () => {
    const { controller, auth, cookies } = buildController();

    await expect(controller.logout(undefined, requestWithCookie(null), response)).resolves.toBeNull();
    expect(auth.logout).not.toHaveBeenCalled();
    expect(cookies.clear).toHaveBeenCalledWith(response);
  });

  it('verifyPassword verifica con el id y el correo de la sesión', async () => {
    const { controller, auth } = buildController();

    await expect(controller.verifyPassword({ password: 'Secreta123' }, user)).resolves.toEqual({ verified: true });
    expect(auth.verifyCurrentPassword).toHaveBeenCalledWith('u-1', 'ana@xrlab.test', 'Secreta123');
  });

  it('setPassword delega con token y contraseña y responde null', async () => {
    const { controller, passwordLinks } = buildController();

    await expect(controller.setPassword({ token: 'tok', password: 'Nueva12345' }, 'req-1')).resolves.toBeNull();
    expect(passwordLinks.complete).toHaveBeenCalledWith('tok', 'Nueva12345', 'req-1');
  });

  it('forgotPassword delega con el correo y responde null', async () => {
    const { controller, passwordLinks } = buildController();

    await expect(controller.forgotPassword({ email: 'ana@xrlab.test' })).resolves.toBeNull();
    expect(passwordLinks.request).toHaveBeenCalledWith('ana@xrlab.test');
  });

  it('accessStatus envuelve el estado que calcula FirstAccessService', async () => {
    const { controller, firstAccess } = buildController();

    await expect(controller.accessStatus({ email: 'ana@xrlab.test' })).resolves.toEqual({ status: 'FIRST_ACCESS' });
    expect(firstAccess.status).toHaveBeenCalledWith('ana@xrlab.test');
  });

  it('firstAccessComplete pasa correo, contraseña y request id', async () => {
    const { controller, firstAccess } = buildController();

    await expect(
      controller.firstAccessComplete({ email: 'ana@xrlab.test', password: 'Nueva12345', passwordConfirmation: 'Nueva12345' }, 'req-1'),
    ).resolves.toEqual({ email: 'ana@xrlab.test' });
    expect(firstAccess.complete).toHaveBeenCalledWith('ana@xrlab.test', 'Nueva12345', 'req-1');
  });

  it('sessionCheck expone uid, correo, rol y perfil del usuario autenticado', () => {
    const { controller } = buildController();

    expect(controller.sessionCheck(user)).toEqual({ uid: 'u-1', email: 'ana@xrlab.test', role: 'STUDENT', profile: user.profile });
  });

  it('studentCheck y adminCheck informan el área según el endpoint', () => {
    const { controller } = buildController();

    expect(controller.studentCheck(user)).toEqual({ role: 'STUDENT', area: 'student' });
    expect(controller.adminCheck({ ...user, role: 'ADMIN' })).toEqual({ role: 'ADMIN', area: 'admin' });
  });
});
