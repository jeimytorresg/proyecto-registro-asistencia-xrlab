import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { AuditService } from '../audit/audit.service';
import type { Env } from '../config/env.schema';
import type { DatabaseService } from '../database/database.service';
import type { MailService } from '../mail/mail.service';
import type { AuthTokensRepository } from './auth-tokens.repository';
import { loginAttemptKey } from './login-attempts.service';
import { PasswordLinkService } from './password-link.service';
import { PasswordService } from './password.service';
import { hashOpaqueToken, TokenService } from './token.service';
import type { UsersRepository } from './users.repository';

const TOKEN = 'token-de-invitacion-0123456789';
const PASSWORD = 'nueva-contraseña-1';
const LOCKED = { id: 'u-1', email: 'ana@xrlab.test', role: 'TEACHER', first_access: true, active: true };
const USER = {
  id: 'u-1',
  email: 'ana@xrlab.test',
  firstName: 'Ana',
  active: true,
  passwordHash: null as string | null,
  legacyPassword: null as { hash: string; salt: string } | null,
};

function build(locked: Partial<typeof LOCKED> | null = {}) {
  const config = {
    get: (key: string) => ({ AUTH_TOKEN_TTL_HOURS: 48, APP_BASE_URL: 'https://app.test/' })[key],
  } as unknown as ConfigService<Env, true>;
  const client = { query: jest.fn().mockResolvedValue({ rows: locked ? [{ ...LOCKED, ...locked }] : [] }) };
  const db = { withTransaction: jest.fn((work: (c: typeof client) => Promise<unknown>) => work(client)) };
  const users = { findByEmail: jest.fn().mockResolvedValue(USER) };
  const tokensRepo = {
    issueAuthToken: jest.fn().mockResolvedValue(true),
    discardAuthToken: jest.fn().mockResolvedValue(undefined),
    findAuthTokenOwner: jest.fn().mockResolvedValue('u-1'),
    consumeAuthToken: jest.fn().mockResolvedValue(true),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
  };
  const mail = { send: jest.fn().mockResolvedValue('SENT') };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new PasswordLinkService(
    db as unknown as DatabaseService,
    users as unknown as UsersRepository,
    tokensRepo as unknown as AuthTokensRepository,
    new TokenService({} as JwtService, config),
    new PasswordService(),
    mail as unknown as MailService,
    audit as unknown as AuditService,
    config,
  );
  const updateParams = (): unknown[] | undefined =>
    client.query.mock.calls.find(([text]) => /update users_profiles/.test(String(text)))?.[1];

  return { service, client, db, users, tokensRepo, mail, audit, updateParams };
}

describe('PasswordLinkService.request', () => {
  it('envía el enlace y guarda solo el hash del token', async () => {
    const { service, tokensRepo, mail } = build();

    await service.request('ana@xrlab.test');

    const sent = mail.send.mock.calls[0]?.[0];
    const rawToken = new URL(sent.text.match(/https:\/\/\S+/)[0]).searchParams.get('token') ?? '';
    expect(sent.to).toBe('ana@xrlab.test');
    expect(sent.text).toContain('https://app.test/set-password?token=');
    expect(tokensRepo.issueAuthToken.mock.calls[0]?.[0].tokenHash).toBe(hashOpaqueToken(rawToken));
  });

  it.each([
    ['sin contraseña', {}, 'INVITE', 'Bienvenido'],
    ['con contraseña', { passwordHash: 'hash' }, 'RESET', 'restablecer'],
    ['con contraseña importada', { legacyPassword: { hash: 'h', salt: 's' } }, 'RESET', 'restablecer'],
  ])('a una cuenta %s le escribe el correo que corresponde', async (_name, overrides, purpose, subject) => {
    const { service, users, tokensRepo, mail } = build();
    users.findByEmail.mockResolvedValue({ ...USER, ...overrides });

    await service.request('ana@xrlab.test');

    expect(tokensRepo.issueAuthToken).toHaveBeenCalledWith(expect.objectContaining({ purpose }));
    expect(mail.send.mock.calls[0]?.[0].subject).toContain(subject);
  });

  it('si ya se pidió un enlace hace poco no envía otro correo', async () => {
    const { service, tokensRepo, mail } = build();
    tokensRepo.issueAuthToken.mockResolvedValue(false);

    await expect(service.request('ana@xrlab.test')).resolves.toBeUndefined();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it.each([
    ['no existe', null],
    ['está inactiva', { ...USER, active: false }],
  ])('no envía nada ni falla cuando la cuenta %s', async (_name, user) => {
    const { service, users, mail } = build();
    users.findByEmail.mockResolvedValue(user);

    await expect(service.request('ana@xrlab.test')).resolves.toBeUndefined();
    expect(mail.send).not.toHaveBeenCalled();
  });

  it.each([new Error('Resend caído'), 'fallo raro'])('no revela fallos del proveedor de correo', async (failure) => {
    const { service, mail } = build();
    mail.send.mockRejectedValue(failure);

    await expect(service.request('ana@xrlab.test')).resolves.toBeUndefined();
  });

  it('si el correo no sale, descarta el enlace para poder pedir otro en seguida', async () => {
    const { service, mail, tokensRepo } = build();
    mail.send.mockRejectedValue(new Error('Resend caído'));

    await service.request('ana@xrlab.test');

    expect(tokensRepo.discardAuthToken).toHaveBeenCalledWith(tokensRepo.issueAuthToken.mock.calls[0]?.[0].tokenHash);
  });

  it('si el correo sale, conserva el enlace', async () => {
    const { service, tokensRepo } = build();

    await service.request('ana@xrlab.test');

    expect(tokensRepo.discardAuthToken).not.toHaveBeenCalled();
  });
});

describe('PasswordLinkService.complete', () => {
  it('guarda un hash argon2, cierra sesiones y enlaces, y audita el primer ingreso', async () => {
    const { service, client, tokensRepo, audit, updateParams } = build();

    await service.complete(TOKEN, PASSWORD, 'req-1');

    expect(tokensRepo.findAuthTokenOwner).toHaveBeenCalledWith(hashOpaqueToken(TOKEN));
    expect(updateParams()?.[0]).toBe('u-1');
    expect(updateParams()?.[1]).toMatch(/^\$argon2id\$/);
    expect(tokensRepo.revokeAllForUser).toHaveBeenCalledWith(client, 'u-1');
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'FIRST_ACCESS_COMPLETED', actorRole: 'TEACHER', requestId: 'req-1' }),
    );
  });

  it('quita el bloqueo por intentos fallidos para poder entrar con la contraseña nueva', async () => {
    const { service, client } = build();

    await service.complete(TOKEN, PASSWORD, 'req-1');

    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('delete from auth_attempts'), [
      loginAttemptKey('ana@xrlab.test'),
    ]);
  });

  it('bloquea la cuenta antes de usar el enlace, igual que al restablecer el acceso', async () => {
    const { service, client, tokensRepo } = build();

    await service.complete(TOKEN, PASSWORD, 'req-1');

    expect(String(client.query.mock.calls[0]?.[0])).toContain('for update of profile');
    expect(client.query.mock.invocationCallOrder[0]).toBeLessThan(tokensRepo.consumeAuthToken.mock.invocationCallOrder[0] ?? 0);
  });

  it('restablecer una contraseña existente no cuenta como primer ingreso', async () => {
    const { service, audit } = build({ first_access: false });

    await service.complete(TOKEN, PASSWORD, 'req-1');

    expect(audit.record).not.toHaveBeenCalled();
  });

  it('rechaza un enlace inválido, vencido o ya usado sin abrir la transacción', async () => {
    const { service, db, tokensRepo } = build();
    tokensRepo.findAuthTokenOwner.mockResolvedValue(null);

    await expect(service.complete(TOKEN, PASSWORD, 'req-1')).rejects.toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['la cuenta se desactivó', { active: false }, true],
    ['la cuenta ya no existe', null, true],
    ['otra petición usó o invalidó el enlace', {}, false],
  ])('no guarda nada si mientras tanto %s', async (_name, locked, consumed) => {
    const { service, tokensRepo, updateParams } = build(locked);
    tokensRepo.consumeAuthToken.mockResolvedValue(consumed);

    await expect(service.complete(TOKEN, PASSWORD, 'req-1')).rejects.toMatchObject({ code: 'AUTH_TOKEN_INVALID' });
    expect(updateParams()).toBeUndefined();
  });
});
