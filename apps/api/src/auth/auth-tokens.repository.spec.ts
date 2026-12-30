import type { PoolClient } from 'pg';
import type { DatabaseService } from '../database/database.service';
import { AuthTokensRepository, LINK_WAIT_MINUTES, LINKS_PER_ACCOUNT_PER_DAY } from './auth-tokens.repository';

function buildRepository() {
  const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
  const db = {
    query: jest.fn(),
    withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client as unknown as PoolClient)),
  };
  const repository = new AuthTokensRepository(db as unknown as DatabaseService);

  return { repository, db, client };
}

describe('AuthTokensRepository', () => {
  describe('issueAuthToken', () => {
    const params = {
      userProfileId: 'u-1',
      purpose: 'RESET' as const,
      tokenHash: 'hash-1',
      expiresAt: new Date('2026-06-01T00:00:00.000Z'),
    };

    it('bloquea la cuenta, revisa la espera y guarda el enlace en la misma transacción', async () => {
      const { repository, db, client } = buildRepository();

      await expect(repository.issueAuthToken(params)).resolves.toBe(true);

      const statements = client.query.mock.calls.map(([text]) => String(text));
      expect(db.withTransaction).toHaveBeenCalledTimes(1);
      expect(statements[0]).toContain('for update');
      expect(client.query.mock.calls[1]?.[1]).toEqual(['u-1', LINK_WAIT_MINUTES]);
      expect(client.query.mock.calls[3]).toEqual([
        expect.stringContaining('insert into auth_tokens'),
        ['u-1', 'RESET', 'hash-1', params.expiresAt],
      ]);
    });

    it('invalida los enlaces anteriores antes de guardar el nuevo', async () => {
      const { repository, client } = buildRepository();

      await repository.issueAuthToken(params);

      expect(client.query.mock.calls[2]).toEqual([
        expect.stringMatching(/update auth_tokens set used_at = now\(\)[\s\S]*used_at is null/),
        ['u-1'],
      ]);
    });

    it('cuenta los enlaces del día aunque ya estén usados', async () => {
      const { repository, client } = buildRepository();
      client.query.mockResolvedValue({ rows: [{ waiting: false, today: LINKS_PER_ACCOUNT_PER_DAY }] });

      await expect(repository.issueAuthToken(params)).resolves.toBe(false);

      expect(String(client.query.mock.calls[1]?.[0])).toMatch(/created_at > now\(\) - interval '24 hours'/);
      expect(client.query.mock.calls.some(([text]) => /insert|update auth_tokens/.test(String(text)))).toBe(false);
    });

    it('un enlace menos que el tope del día todavía se envía', async () => {
      const { repository, client } = buildRepository();
      client.query.mockResolvedValue({ rows: [{ waiting: false, today: LINKS_PER_ACCOUNT_PER_DAY - 1 }] });

      await expect(repository.issueAuthToken(params)).resolves.toBe(true);
    });

    it('con un enlace reciente sin usar no guarda otro ni invalida el anterior', async () => {
      const { repository, client } = buildRepository();
      client.query.mockResolvedValue({ rows: [{ waiting: true, today: 1 }] });

      await expect(repository.issueAuthToken(params)).resolves.toBe(false);

      expect(client.query.mock.calls.some(([text]) => /insert|update auth_tokens/.test(String(text)))).toBe(false);
    });
  });

  describe('discardAuthToken', () => {
    it('libera la espera de un enlace que no se pudo enviar', async () => {
      const { repository, db } = buildRepository();

      await repository.discardAuthToken('hash-1');

      expect(db.query).toHaveBeenCalledWith(
        expect.stringMatching(/update auth_tokens set used_at = now\(\)[\s\S]*token_hash = \$1/),
        ['hash-1'],
      );
    });
  });

  describe('findAuthTokenOwner', () => {
    it.each([
      [[{ user_profile_id: 'u-1' }], 'u-1'],
      [[], null],
    ])('solo reconoce enlaces vigentes y sin usar', async (rows, expected) => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows });

      await expect(repository.findAuthTokenOwner('hash-1')).resolves.toBe(expected);
      expect(db.query).toHaveBeenCalledWith(expect.stringMatching(/used_at is null and expires_at > now\(\)/), ['hash-1']);
    });
  });

  describe('consumeAuthToken', () => {
    it.each([
      [[{ id: 'tok-1' }], true],
      [[], false],
    ])('marca el enlace como usado una sola vez', async (rows, expected) => {
      const { repository, client } = buildRepository();
      client.query.mockResolvedValue({ rows });

      await expect(repository.consumeAuthToken(client as unknown as PoolClient, 'hash-1')).resolves.toBe(expected);
      expect(client.query).toHaveBeenCalledWith(expect.stringContaining('used_at is null'), ['hash-1']);
    });
  });

  describe('createRefreshToken', () => {
    it('sin familia pasa null para que la base abra una nueva y devuelve su id', async () => {
      const { repository, db } = buildRepository();
      const expiresAt = new Date('2026-06-01T00:00:00.000Z');
      db.query.mockResolvedValue({ rows: [{ family_id: 'fam-new' }] });

      await expect(repository.createRefreshToken({ userProfileId: 'u-1', tokenHash: 'h', expiresAt })).resolves.toBe('fam-new');
      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('insert into refresh_tokens'), ['u-1', null, 'h', expiresAt]);
    });

    it('con familia la reutiliza', async () => {
      const { repository, db } = buildRepository();
      const expiresAt = new Date('2026-06-01T00:00:00.000Z');
      db.query.mockResolvedValue({ rows: [{ family_id: 'fam-1' }] });

      await repository.createRefreshToken({ userProfileId: 'u-1', familyId: 'fam-1', tokenHash: 'h', expiresAt });

      expect(db.query).toHaveBeenCalledWith(expect.any(String), ['u-1', 'fam-1', 'h', expiresAt]);
    });

    it('devuelve cadena vacía si la base no devolvió fila', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await expect(
        repository.createRefreshToken({ userProfileId: 'u-1', tokenHash: 'h', expiresAt: new Date() }),
      ).resolves.toBe('');
    });
  });

  describe('revokeActiveRefreshToken', () => {
    it('mapea la fila revocada a un registro', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [{ id: 'rt-1', user_profile_id: 'u-1', family_id: 'fam-1' }] });

      await expect(repository.revokeActiveRefreshToken('h')).resolves.toEqual({
        id: 'rt-1',
        userProfileId: 'u-1',
        familyId: 'fam-1',
      });
      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('revoked_at is null and expires_at > now()'), ['h']);
    });

    it('devuelve null si ya estaba revocado o vencido', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await expect(repository.revokeActiveRefreshToken('h')).resolves.toBeNull();
    });
  });

  describe('findFamilyByTokenHash', () => {
    it('devuelve la familia del token conocido', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [{ family_id: 'fam-1' }] });

      await expect(repository.findFamilyByTokenHash('h')).resolves.toBe('fam-1');
      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('where token_hash = $1'), ['h']);
    });

    it('devuelve null si el token es desconocido', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await expect(repository.findFamilyByTokenHash('h')).resolves.toBeNull();
    });
  });

  describe('revokeFamily / revokeAllForUser', () => {
    it('revokeFamily revoca los tokens vigentes de la familia', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.revokeFamily('fam-1');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('where family_id = $1 and revoked_at is null'), ['fam-1']);
    });

    it('revokeAllForUser cierra las sesiones y los enlaces pendientes del usuario', async () => {
      const { repository, client } = buildRepository();

      await repository.revokeAllForUser(client as unknown as PoolClient, 'u-1');

      expect(client.query).toHaveBeenCalledWith(expect.stringContaining('update refresh_tokens'), ['u-1']);
      expect(client.query).toHaveBeenCalledWith(expect.stringContaining('update auth_tokens'), ['u-1']);
    });
  });
});
