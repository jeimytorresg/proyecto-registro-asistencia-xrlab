import type { PoolClient } from 'pg';
import type { DatabaseService } from '../database/database.service';
import { AuthTokensRepository } from './auth-tokens.repository';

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
  describe('createAuthToken', () => {
    it('invalida los tokens previos del mismo propósito y luego inserta el nuevo, en una transacción', async () => {
      const { repository, db, client } = buildRepository();
      const expiresAt = new Date('2026-06-01T00:00:00.000Z');

      await repository.createAuthToken({ userProfileId: 'u-1', purpose: 'RESET', tokenHash: 'hash-1', expiresAt });

      expect(db.withTransaction).toHaveBeenCalledTimes(1);
      expect(client.query).toHaveBeenCalledTimes(2);
      expect(client.query.mock.calls[0]).toEqual([expect.stringContaining('set used_at = now()'), ['u-1', 'RESET']]);
      expect(client.query.mock.calls[1]).toEqual([expect.stringContaining('insert into auth_tokens'), ['u-1', 'RESET', 'hash-1', expiresAt]]);
    });
  });

  describe('consumeAuthToken', () => {
    it('devuelve el dueño del token cuando es válido', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [{ user_profile_id: 'u-1' }] });

      await expect(repository.consumeAuthToken('hash-1')).resolves.toBe('u-1');
      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('expires_at > now()'), ['hash-1']);
    });

    it('devuelve null si está usado, vencido o no existe', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await expect(repository.consumeAuthToken('hash-1')).resolves.toBeNull();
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

    it('revokeAllForUser revoca todos los tokens vigentes del usuario', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.revokeAllForUser('u-1');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('where user_profile_id = $1 and revoked_at is null'), ['u-1']);
    });
  });
});
