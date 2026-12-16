import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type { UserRole } from '../common/roles';
import type { FirebaseLegacyHash } from './firebase-scrypt';

export interface UserProfile {
  id: string;
  firebaseUid: string;
  email: string;
  role: UserRole;
  firstName: string;
  lastName: string;
  active: boolean;
  lastLoginAt: string | null;
}

export interface UserWithCredentials extends UserProfile {
  passwordHash: string | null;
  /** Los access tokens emitidos antes de esta fecha ya no valen (restablecer acceso, contraseña nueva). */
  sessionsRevokedAt: Date | null;
  /** Hash importado de Firebase Auth; se reemplaza por argon2id en el primer login correcto. */
  legacyPassword: FirebaseLegacyHash | null;
}

interface UserRow {
  id: string;
  firebase_uid: string;
  email: string;
  role: UserRole;
  first_name: string;
  last_name: string;
  active: boolean;
  last_login_at: Date | null;
  password_hash: string | null;
  sessions_revoked_at: Date | null;
  legacy_password_hash: string | null;
  legacy_password_salt: string | null;
}

/**
 * "Desactivar" en el panel solo marca `students`/`teachers`: aquí la cuenta deja de estar activa también, así que
 * el login, el refresh y el guard dejan de aceptarla (y vuelve a valer al reactivar el registro).
 */
const USER_SELECT = `
  select
    profile.id, profile.firebase_uid, profile.email::text as email, profile.role, profile.first_name,
    profile.last_name, profile.last_login_at, profile.password_hash, profile.sessions_revoked_at,
    profile.legacy_password_hash, profile.legacy_password_salt,
    (profile.active and coalesce(student.active, true) and coalesce(teacher.active, true)) as active
  from users_profiles profile
  left join students student on student.user_profile_id = profile.id
  left join teachers teacher on teacher.user_profile_id = profile.id
`;

function toUser(row: UserRow): UserWithCredentials {
  return {
    id: row.id,
    firebaseUid: row.firebase_uid,
    email: row.email,
    role: row.role,
    firstName: row.first_name,
    lastName: row.last_name,
    active: row.active,
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    passwordHash: row.password_hash,
    sessionsRevokedAt: row.sessions_revoked_at,
    legacyPassword:
      row.legacy_password_hash && row.legacy_password_salt
        ? { hash: row.legacy_password_hash, salt: row.legacy_password_salt }
        : null,
  };
}

/** Quita los datos de credenciales antes de exponer el usuario fuera del módulo de auth. */
export function toPublicProfile(user: UserWithCredentials): UserProfile {
  const { passwordHash: _passwordHash, sessionsRevokedAt: _sessionsRevokedAt, legacyPassword: _legacy, ...profile } = user;

  return profile;
}

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DatabaseService) {}

  async findByEmail(email: string): Promise<UserWithCredentials | null> {
    const result = await this.db.query<UserRow>(
      `${USER_SELECT} where profile.email = $1 limit 1;`,
      [email],
    );

    return result.rows[0] ? toUser(result.rows[0]) : null;
  }

  async findById(id: string): Promise<UserWithCredentials | null> {
    const result = await this.db.query<UserRow>(
      `${USER_SELECT} where profile.id = $1 limit 1;`,
      [id],
    );

    return result.rows[0] ? toUser(result.rows[0]) : null;
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db.query(
      // La contraseña nueva reemplaza cualquier otra credencial: el hash importado y el primer ingreso pendiente.
      `update users_profiles
       set password_hash = $2, legacy_password_hash = null, legacy_password_salt = null,
           first_access_enabled = false, updated_at = now()
       where id = $1;`,
      [id, passwordHash],
    );
  }

  /** Reemplaza el hash importado de Firebase por argon2id y lo borra: deja de existir una segunda credencial. */
  async upgradeLegacyPassword(id: string, passwordHash: string): Promise<void> {
    await this.db.query(
      `update users_profiles
       set password_hash = $2, legacy_password_hash = null, legacy_password_salt = null, updated_at = now()
       where id = $1;`,
      [id, passwordHash],
    );
  }

  /** Invalida los access tokens ya emitidos. Truncado al segundo porque el `iat` del JWT está en segundos. */
  async markSessionsRevoked(id: string): Promise<void> {
    await this.db.query(
      `update users_profiles set sessions_revoked_at = date_trunc('second', now()), updated_at = now() where id = $1;`,
      [id],
    );
  }

  async touchLastLogin(id: string): Promise<void> {
    await this.db.query(`update users_profiles set last_login_at = now() where id = $1;`, [id]);
  }
}
