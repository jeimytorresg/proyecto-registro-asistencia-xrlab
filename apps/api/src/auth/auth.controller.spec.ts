import type { AuthService, SessionTokens } from './auth.service';
import { AuthController } from './auth.controller';
import type { FirstAccessService } from './first-access.service';
import type { AuthenticatedUser } from './jwt-auth.guard';

const tokens = { accessToken: 'acc', refreshToken: 'ref' } as unknown as SessionTokens;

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
    setPassword: jest.fn().mockResolvedValue(undefined),
    forgotPassword: jest.fn().mockResolvedValue(undefined),
  };
  const firstAccess = {
    status: jest.fn().mockResolvedValue('FIRST_ACCESS'),
    complete: jest.fn().mockResolvedValue({ email: 'ana@xrlab.test' }),
  };
  const controller = new AuthController(auth as unknown as AuthService, firstAccess as unknown as FirstAccessService);

  return { controller, auth, firstAccess };
}

describe('AuthController', () => {
  it('login delega con correo y contraseña y devuelve los tokens', async () => {
    const { controller, auth } = buildController();

    await expect(controller.login({ email: 'ana@xrlab.test', password: 'Secreta123' })).resolves.toBe(tokens);
    expect(auth.login).toHaveBeenCalledWith('ana@xrlab.test', 'Secreta123');
  });

  it('refresh delega con el refresh token', async () => {
    const { controller, auth } = buildController();

    await expect(controller.refresh({ refreshToken: 'ref-1' })).resolves.toBe(tokens);
    expect(auth.refresh).toHaveBeenCalledWith('ref-1');
  });

  it('logout revoca el token y responde null', async () => {
    const { controller, auth } = buildController();

    await expect(controller.logout({ refreshToken: 'ref-1' })).resolves.toBeNull();
    expect(auth.logout).toHaveBeenCalledWith('ref-1');
  });

  it('setPassword delega con token y contraseña y responde null', async () => {
    const { controller, auth } = buildController();

    await expect(controller.setPassword({ token: 'tok', password: 'Nueva12345' })).resolves.toBeNull();
    expect(auth.setPassword).toHaveBeenCalledWith('tok', 'Nueva12345');
  });

  it('forgotPassword delega con el correo y responde null', async () => {
    const { controller, auth } = buildController();

    await expect(controller.forgotPassword({ email: 'ana@xrlab.test' })).resolves.toBeNull();
    expect(auth.forgotPassword).toHaveBeenCalledWith('ana@xrlab.test');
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
