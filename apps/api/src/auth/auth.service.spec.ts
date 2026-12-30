import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { ApiError } from '../common/api-error';
import type { Env } from '../config/env.schema';
import type { AuthTokensRepository } from './auth-tokens.repository';
import { AuthService } from './auth.service';
import type { LoginAttemptsService } from './login-attempts.service';
import { PasswordService } from './password.service';
import { hashOpaqueToken, TokenService } from './token.service';
import type { UsersRepository, UserWithCredentials } from './users.repository';

const CONFIG_VALUES: Record<string, unknown> = {
  JWT_ACCESS_SECRET: 'unit-test-secret-unit-test-secret-0123456789',
  JWT_ACCESS_TTL_S: 900,
  REFRESH_TTL_DAYS: 30,
  // Parámetros del vector de prueba publicado en github.com/firebase/scrypt.
  FIREBASE_HASH_SIGNER_KEY: 'jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==',
  FIREBASE_HASH_SALT_SEPARATOR: 'Bw==',
  FIREBASE_HASH_ROUNDS: 8,
  FIREBASE_HASH_MEM_COST: 14,
};

const FIREBASE_VECTOR = {
  password: 'user1password',
  salt: '42xEC+ixf3L2lw==',
  hash: 'lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==',
};

const buildConfig = (values: Record<string, unknown>): ConfigService<Env, true> =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService<Env, true>;

const config = buildConfig(CONFIG_VALUES);

function buildUser(overrides: Partial<UserWithCredentials> = {}): UserWithCredentials {
  return {
    id: 'user-1',
    firebaseUid: 'uid-1',
    email: 'ana@xrlab.test',
    role: 'STUDENT',
    firstName: 'Ana',
    lastName: 'Pérez',
    active: true,
    lastLoginAt: null,
    passwordHash: null,
    sessionsRevokedAt: null,
    legacyPassword: null,
    ...overrides,
  };
}

describe('AuthService', () => {
  let users: jest.Mocked<
    Pick<UsersRepository, 'findByEmail' | 'findById' | 'upgradeLegacyPassword' | 'replacePasswordHash' | 'touchLastLogin'>
  >;
  let tokensRepo: jest.Mocked<
    Pick<
      AuthTokensRepository,
      | 'createRefreshToken'
      | 'revokeActiveRefreshToken'
      | 'findFamilyByTokenHash'
      | 'revokeFamily'
    >
  >;
  let attempts: jest.Mocked<Pick<LoginAttemptsService, 'isBlocked' | 'recordFailure' | 'clear'>>;
  let passwords: PasswordService;
  let tokenService: TokenService;
  let service: AuthService;
  let storedHash: string;

  beforeAll(async () => {
    passwords = new PasswordService();
    storedHash = await passwords.hash('contraseña-correcta-1');
  });

  beforeEach(() => {
    users = {
      findByEmail: jest.fn(),
      findById: jest.fn(),
      upgradeLegacyPassword: jest.fn().mockResolvedValue(undefined),
      replacePasswordHash: jest.fn().mockResolvedValue(undefined),
      touchLastLogin: jest.fn().mockResolvedValue(undefined),
    };
    tokensRepo = {
      createRefreshToken: jest.fn().mockResolvedValue('family-1'),
      revokeActiveRefreshToken: jest.fn(),
      findFamilyByTokenHash: jest.fn(),
      revokeFamily: jest.fn().mockResolvedValue(undefined),
    };
    attempts = {
      isBlocked: jest.fn().mockResolvedValue(false),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      clear: jest.fn().mockResolvedValue(undefined),
    };

    const jwt = {
      signAsync: jest.fn().mockResolvedValue('signed.jwt.token'),
      verifyAsync: jest.fn(),
    } as unknown as JwtService;
    tokenService = new TokenService(jwt, config);

    service = buildService(CONFIG_VALUES);
  });

  function buildService(values: Record<string, unknown>): AuthService {
    return new AuthService(
      users as unknown as UsersRepository,
      tokensRepo as unknown as AuthTokensRepository,
      passwords,
      tokenService,
      buildConfig(values),
      attempts as unknown as LoginAttemptsService,
    );
  }

  describe('login', () => {
    it('devuelve tokens y perfil sin hash cuando las credenciales son correctas', async () => {
      users.findByEmail.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      const session = await service.login('ana@xrlab.test', 'contraseña-correcta-1');

      expect(session.accessToken).toBe('signed.jwt.token');
      expect(session.refreshToken.length).toBeGreaterThan(20);
      expect(session.expiresIn).toBe(900);
      expect(session.user).not.toHaveProperty('passwordHash');
      expect(users.touchLastLogin).toHaveBeenCalledWith('user-1');
    });

    describe('con una contraseña guardada con parámetros anteriores', () => {
      let olderHash: string;

      beforeAll(async () => {
        olderHash = await argon2.hash('contraseña-correcta-1', { type: argon2.argon2id, timeCost: 3 });
      });

      it('al acertar la renueva, solo si nadie la cambió mientras tanto', async () => {
        users.findByEmail.mockResolvedValue(buildUser({ passwordHash: olderHash }));

        await service.login('ana@xrlab.test', 'contraseña-correcta-1');

        expect(users.replacePasswordHash).toHaveBeenCalledWith('user-1', olderHash, expect.stringContaining('m=19456,t=2,p=1'));
      });

      it('si falla el ingreso no la toca', async () => {
        users.findByEmail.mockResolvedValue(buildUser({ passwordHash: olderHash }));

        await expect(service.login('ana@xrlab.test', 'otra')).rejects.toBeInstanceOf(ApiError);
        expect(users.replacePasswordHash).not.toHaveBeenCalled();
      });

      it.each([new Error('base caída'), 'fallo raro'])('si no se puede guardar, igual deja entrar', async (failure) => {
        users.findByEmail.mockResolvedValue(buildUser({ passwordHash: olderHash }));
        users.replacePasswordHash.mockRejectedValue(failure);

        await expect(service.login('ana@xrlab.test', 'contraseña-correcta-1')).resolves.toMatchObject({ expiresIn: 900 });
      });
    });

    it('una contraseña con los parámetros actuales no se vuelve a guardar', async () => {
      users.findByEmail.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      await service.login('ana@xrlab.test', 'contraseña-correcta-1');

      expect(users.replacePasswordHash).not.toHaveBeenCalled();
    });

    it('guarda solo el hash del refresh token, nunca el valor entregado', async () => {
      users.findByEmail.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      const session = await service.login('ana@xrlab.test', 'contraseña-correcta-1');
      const saved = tokensRepo.createRefreshToken.mock.calls[0]?.[0];

      expect(saved?.tokenHash).toBe(hashOpaqueToken(session.refreshToken));
      expect(saved?.tokenHash).not.toBe(session.refreshToken);
    });

    it.each([
      ['contraseña incorrecta', buildUser({ passwordHash: 'x' }), 'otra-contraseña'],
      ['correo inexistente', null, 'contraseña-correcta-1'],
      ['cuenta inactiva', buildUser({ active: false, passwordHash: 'x' }), 'contraseña-correcta-1'],
      ['cuenta sin contraseña definida', buildUser({ passwordHash: null }), 'contraseña-correcta-1'],
    ])('responde el mismo error genérico con %s', async (_label, user, password) => {
      users.findByEmail.mockResolvedValue(user);

      await expect(service.login('ana@xrlab.test', password)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CREDENTIALS',
      });
      expect(tokensRepo.createRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('login: intentos fallidos por cuenta', () => {
    it('con la cuenta bloqueada responde 429 sin verificar la contraseña', async () => {
      attempts.isBlocked.mockResolvedValue(true);
      users.findByEmail.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      await expect(service.login('ana@xrlab.test', 'contraseña-correcta-1')).rejects.toMatchObject({
        code: 'AUTH_TOO_MANY_ATTEMPTS',
      });
      expect(users.findByEmail).not.toHaveBeenCalled();
    });

    it('un fallo suma un intento a esa cuenta, exista o no', async () => {
      users.findByEmail.mockResolvedValue(null);

      await expect(service.login('nadie@xrlab.test', 'x')).rejects.toMatchObject({ code: 'AUTH_INVALID_CREDENTIALS' });
      expect(attempts.recordFailure).toHaveBeenCalledWith('nadie@xrlab.test');
      expect(attempts.clear).not.toHaveBeenCalled();
    });

    it('un login correcto borra el contador', async () => {
      users.findByEmail.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      await service.login('ana@xrlab.test', 'contraseña-correcta-1');

      expect(attempts.clear).toHaveBeenCalledWith('ana@xrlab.test');
      expect(attempts.recordFailure).not.toHaveBeenCalled();
    });
  });

  describe('verifyCurrentPassword', () => {
    it('acepta la contraseña de la cuenta y borra el contador de fallos', async () => {
      users.findById.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      await expect(
        service.verifyCurrentPassword('user-1', 'ana@xrlab.test', 'contraseña-correcta-1'),
      ).resolves.toBeUndefined();
      expect(users.findById).toHaveBeenCalledWith('user-1');
      expect(attempts.clear).toHaveBeenCalledWith('ana@xrlab.test');
      expect(tokensRepo.createRefreshToken).not.toHaveBeenCalled();
    });

    it('una contraseña incorrecta responde 400 INVALID_PASSWORD y suma un fallo', async () => {
      users.findById.mockResolvedValue(buildUser({ passwordHash: storedHash }));

      const error = await service
        .verifyCurrentPassword('user-1', 'ana@xrlab.test', 'otra-contraseña-1')
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe('INVALID_PASSWORD');
      expect((error as ApiError).getStatus()).toBe(400);
      expect(attempts.recordFailure).toHaveBeenCalledWith('ana@xrlab.test');
      expect(attempts.clear).not.toHaveBeenCalled();
    });

    it('con la cuenta bloqueada responde 429 sin verificar', async () => {
      attempts.isBlocked.mockResolvedValue(true);

      await expect(
        service.verifyCurrentPassword('user-1', 'ana@xrlab.test', 'contraseña-correcta-1'),
      ).rejects.toMatchObject({ code: 'AUTH_TOO_MANY_ATTEMPTS' });
      expect(users.findById).not.toHaveBeenCalled();
    });

    it('una cuenta inactiva o inexistente no se verifica', async () => {
      users.findById.mockResolvedValue(buildUser({ passwordHash: storedHash, active: false }));

      await expect(
        service.verifyCurrentPassword('user-1', 'ana@xrlab.test', 'contraseña-correcta-1'),
      ).rejects.toMatchObject({ code: 'INVALID_PASSWORD' });

      users.findById.mockResolvedValue(null);

      await expect(
        service.verifyCurrentPassword('user-1', 'ana@xrlab.test', 'contraseña-correcta-1'),
      ).rejects.toMatchObject({ code: 'INVALID_PASSWORD' });
    });
  });

  describe('login con contraseña migrada de Firebase', () => {
    const migrated = (): UserWithCredentials =>
      buildUser({ passwordHash: null, legacyPassword: { hash: FIREBASE_VECTOR.hash, salt: FIREBASE_VECTOR.salt } });

    it('acepta la contraseña de Firebase y la reemplaza por argon2id', async () => {
      users.findByEmail.mockResolvedValue(migrated());

      await expect(service.login('ana@xrlab.test', FIREBASE_VECTOR.password)).resolves.toHaveProperty('accessToken');

      const [userId, newHash] = users.upgradeLegacyPassword.mock.calls[0] ?? [];
      expect(userId).toBe('user-1');
      expect(newHash).toMatch(/^\$argon2id\$/);
    });

    it('rechaza una contraseña incorrecta sin tocar el hash migrado', async () => {
      users.findByEmail.mockResolvedValue(migrated());

      await expect(service.login('ana@xrlab.test', 'otra-contraseña-1')).rejects.toMatchObject({
        code: 'AUTH_INVALID_CREDENTIALS',
      });
      expect(users.upgradeLegacyPassword).not.toHaveBeenCalled();
    });

    it('sin los parámetros de hash de Firebase no deja entrar a cuentas migradas', async () => {
      const withoutFirebase = buildService({ ...CONFIG_VALUES, FIREBASE_HASH_SIGNER_KEY: undefined });
      users.findByEmail.mockResolvedValue(migrated());

      await expect(withoutFirebase.login('ana@xrlab.test', FIREBASE_VECTOR.password)).rejects.toMatchObject({
        code: 'AUTH_INVALID_CREDENTIALS',
      });
      expect(users.upgradeLegacyPassword).not.toHaveBeenCalled();
    });
  });

  describe('refresh', () => {
    it('rota el token conservando la familia', async () => {
      tokensRepo.revokeActiveRefreshToken.mockResolvedValue({
        id: 'rt-1',
        userProfileId: 'user-1',
        familyId: 'family-1',
      });
      users.findById.mockResolvedValue(buildUser());

      const session = await service.refresh('refresh-token-valido-0123456789');

      expect(tokensRepo.createRefreshToken).toHaveBeenCalledWith(
        expect.objectContaining({ userProfileId: 'user-1', familyId: 'family-1' }),
      );
      expect(session.refreshToken).not.toBe('refresh-token-valido-0123456789');
    });

    it('revoca toda la familia si se reutiliza un token ya rotado', async () => {
      tokensRepo.revokeActiveRefreshToken.mockResolvedValue(null);
      tokensRepo.findFamilyByTokenHash.mockResolvedValue('family-1');

      await expect(service.refresh('token-ya-usado-0123456789')).rejects.toMatchObject({
        code: 'AUTH_INVALID_TOKEN',
      });
      expect(tokensRepo.revokeFamily).toHaveBeenCalledWith('family-1');
    });

    it('rechaza un token desconocido sin revocar nada', async () => {
      tokensRepo.revokeActiveRefreshToken.mockResolvedValue(null);
      tokensRepo.findFamilyByTokenHash.mockResolvedValue(null);

      await expect(service.refresh('token-inventado-0123456789')).rejects.toBeInstanceOf(ApiError);
      expect(tokensRepo.revokeFamily).not.toHaveBeenCalled();
    });

    it('cierra la familia si el usuario fue desactivado', async () => {
      tokensRepo.revokeActiveRefreshToken.mockResolvedValue({
        id: 'rt-1',
        userProfileId: 'user-1',
        familyId: 'family-1',
      });
      users.findById.mockResolvedValue(buildUser({ active: false }));

      await expect(service.refresh('refresh-token-valido-0123456789')).rejects.toMatchObject({
        code: 'AUTH_INVALID_TOKEN',
      });
      expect(tokensRepo.revokeFamily).toHaveBeenCalledWith('family-1');
    });
  });

  describe('logout', () => {
    it('revoca la familia del refresh token', async () => {
      tokensRepo.findFamilyByTokenHash.mockResolvedValue('family-1');

      await service.logout('refresh-token-valido-0123456789');

      expect(tokensRepo.revokeFamily).toHaveBeenCalledWith('family-1');
    });

    it('no falla con un token desconocido', async () => {
      tokensRepo.findFamilyByTokenHash.mockResolvedValue(null);

      await expect(service.logout('token-inventado-0123456789')).resolves.toBeUndefined();
    });
  });
});
