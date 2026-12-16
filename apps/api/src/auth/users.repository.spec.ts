import type { DatabaseService } from '../database/database.service';
import { toPublicProfile, UsersRepository } from './users.repository';

const baseRow = {
  id: 'u-1',
  firebase_uid: 'fb-1',
  email: 'ana@xrlab.test',
  role: 'STUDENT',
  first_name: 'Ana',
  last_name: 'Pérez',
  active: true,
  last_login_at: new Date('2026-05-01T10:00:00.000Z'),
  password_hash: 'argon2-hash',
  sessions_revoked_at: null,
  legacy_password_hash: null,
  legacy_password_salt: null,
};

function buildRepository() {
  const db = { query: jest.fn() };
  const repository = new UsersRepository(db as unknown as DatabaseService);

  return { repository, db };
}

describe('UsersRepository', () => {
  describe('findByEmail / findById', () => {
    it('findByEmail consulta por correo y mapea la fila al usuario', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [baseRow] });

      const user = await repository.findByEmail('ana@xrlab.test');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('where profile.email = $1'), ['ana@xrlab.test']);
      expect(user).toEqual({
        id: 'u-1',
        firebaseUid: 'fb-1',
        email: 'ana@xrlab.test',
        role: 'STUDENT',
        firstName: 'Ana',
        lastName: 'Pérez',
        active: true,
        lastLoginAt: '2026-05-01T10:00:00.000Z',
        passwordHash: 'argon2-hash',
        sessionsRevokedAt: null,
        legacyPassword: null,
      });
    });

    it('findById consulta por id', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [baseRow] });

      await repository.findById('u-1');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('where profile.id = $1'), ['u-1']);
    });

    it.each(['findByEmail', 'findById'] as const)('%s devuelve null si no hay fila', async (method) => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await expect(repository[method]('nadie')).resolves.toBeNull();
    });

    it('la cuenta deja de estar activa si su registro de estudiante o docente fue desactivado', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.findById('u-1');

      const sql = String(db.query.mock.calls[0]?.[0]);
      expect(sql).toContain('coalesce(student.active, true)');
      expect(sql).toContain('coalesce(teacher.active, true)');
    });

    it('lastLoginAt es null si nunca inició sesión', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [{ ...baseRow, last_login_at: null }] });

      await expect(repository.findById('u-1')).resolves.toMatchObject({ lastLoginAt: null });
    });

    it('conserva la fecha de revocación de sesiones', async () => {
      const { repository, db } = buildRepository();
      const revokedAt = new Date('2026-05-02T08:00:00.000Z');
      db.query.mockResolvedValue({ rows: [{ ...baseRow, sessions_revoked_at: revokedAt }] });

      await expect(repository.findById('u-1')).resolves.toMatchObject({ sessionsRevokedAt: revokedAt });
    });
  });

  describe('legacyPassword', () => {
    it('se arma solo cuando hay hash y salt', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({
        rows: [{ ...baseRow, password_hash: null, legacy_password_hash: 'h', legacy_password_salt: 's' }],
      });

      await expect(repository.findById('u-1')).resolves.toMatchObject({ legacyPassword: { hash: 'h', salt: 's' } });
    });

    it.each([
      ['solo hash', 'h', null],
      ['solo salt', null, 's'],
    ])('es null si falta una parte (%s)', async (_label, hash, salt) => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [{ ...baseRow, legacy_password_hash: hash, legacy_password_salt: salt }] });

      await expect(repository.findById('u-1')).resolves.toMatchObject({ legacyPassword: null });
    });
  });

  describe('escrituras', () => {
    it('setPasswordHash guarda el hash del usuario', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.setPasswordHash('u-1', 'nuevo-hash');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('set password_hash = $2'), ['u-1', 'nuevo-hash']);
      const sql = String(db.query.mock.calls[0]?.[0]);
      expect(sql).toContain('legacy_password_hash = null');
      expect(sql).toContain('first_access_enabled = false');
    });

    it('upgradeLegacyPassword reemplaza el hash y borra la credencial de Firebase', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.upgradeLegacyPassword('u-1', 'argon2-hash');

      const [sql, params] = db.query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('legacy_password_hash = null');
      expect(sql).toContain('legacy_password_salt = null');
      expect(params).toEqual(['u-1', 'argon2-hash']);
    });

    it('markSessionsRevoked trunca la fecha al segundo', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.markSessionsRevoked('u-1');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining("date_trunc('second', now())"), ['u-1']);
    });

    it('touchLastLogin actualiza el último ingreso', async () => {
      const { repository, db } = buildRepository();
      db.query.mockResolvedValue({ rows: [] });

      await repository.touchLastLogin('u-1');

      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('last_login_at = now()'), ['u-1']);
    });
  });
});

describe('toPublicProfile', () => {
  it('quita hash, fecha de revocación y credencial legacy', () => {
    const profile = toPublicProfile({
      id: 'u-1',
      firebaseUid: 'fb-1',
      email: 'ana@xrlab.test',
      role: 'STUDENT',
      firstName: 'Ana',
      lastName: 'Pérez',
      active: true,
      lastLoginAt: null,
      passwordHash: 'secreto',
      sessionsRevokedAt: new Date(),
      legacyPassword: { hash: 'h', salt: 's' },
    });

    expect(profile).toEqual({
      id: 'u-1',
      firebaseUid: 'fb-1',
      email: 'ana@xrlab.test',
      role: 'STUDENT',
      firstName: 'Ana',
      lastName: 'Pérez',
      active: true,
      lastLoginAt: null,
    });
    expect(profile).not.toHaveProperty('passwordHash');
    expect(profile).not.toHaveProperty('legacyPassword');
    expect(profile).not.toHaveProperty('sessionsRevokedAt');
  });
});
