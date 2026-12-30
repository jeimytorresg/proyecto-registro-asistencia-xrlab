import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { loginAttemptKey } from '../auth/login-attempts.service';
import { ApiError } from '../common/api-error';
import type { UserRole } from '../common/roles';

/** Estado de la cuenta de acceso tras registrar o restablecer a una persona (contrato de main). */
export interface AccessResult {
  email: string;
  /** `true` mientras la cuenta no tenga contraseña: la crea en su primer ingreso desde el login. */
  firstAccessPending: boolean;
}

/** Tablas con un perfil de acceso asociado. Unión cerrada: es seguro interpolarla en el SQL. */
export type AccountRecordTable = 'students' | 'teachers';

const ROLE_BY_TABLE: Readonly<Record<AccountRecordTable, UserRole>> = {
  students: 'STUDENT',
  teachers: 'TEACHER',
};

/**
 * Solo ADMIN puede restablecer accesos: como el primer ingreso pide solo el correo, quien restablece podría
 * crear la contraseña él mismo y entrar con esa cuenta (misma regla que main).
 */
export function assertCanResetAccess(actor: { role: UserRole }): void {
  if (actor.role !== 'ADMIN') {
    throw new ApiError(403, 'ROLE_FORBIDDEN', 'Solo el administrador puede restablecer accesos.');
  }
}

interface ProfileRow {
  email: string;
  role: UserRole;
  has_password: boolean;
}

/**
 * Sustituye a `ensureAuthAccount`/`resetAuthAccount` de Firebase: el perfil en `users_profiles` ES la cuenta.
 * Todas las operaciones corren dentro de la transacción del llamador.
 */
@Injectable()
export class AccountsService {
  /**
   * Verifica el rol del perfil. Si aún no tiene contraseña, habilita el primer ingreso (como el alta en
   * Firebase, que creaba la cuenta sin contraseña).
   */
  async ensureAccount(client: PoolClient, params: { profileId: string; role: UserRole }): Promise<AccessResult> {
    const profile = await this.lockProfile(client, params);

    if (!profile.has_password) {
      await client.query(
        'update users_profiles set first_access_enabled = true, updated_at = now() where id = $1',
        [params.profileId],
      );
    }

    return { email: profile.email, firstAccessPending: !profile.has_password };
  }

  /**
   * Restablecer acceso: la cuenta queda sin contraseña y con el primer ingreso habilitado. Cierra todas las
   * sesiones (refresh tokens y access tokens ya emitidos), invalida los enlaces de correo pendientes y borra el
   * bloqueo por intentos fallidos.
   */
  async resetAccess(client: PoolClient, params: { profileId: string; role: UserRole }): Promise<AccessResult> {
    const profile = await this.lockProfile(client, params);

    await client.query(
      `update users_profiles
       set password_hash = null,
           legacy_password_hash = null,
           legacy_password_salt = null,
           first_access_enabled = true,
           sessions_revoked_at = date_trunc('second', now()),
           updated_at = now()
       where id = $1`,
      [params.profileId],
    );
    await this.closeSessionsAndLinks(client, params.profileId);
    // Si la cuenta estaba bloqueada por intentos fallidos, el restablecimiento también la libera.
    await client.query('delete from auth_attempts where key = $1', [loginAttemptKey(profile.email)]);

    return { email: profile.email, firstAccessPending: true };
  }

  /** Restablece el acceso del perfil asociado a un estudiante o docente. El registro debe estar activo. */
  async resetRecordAccess(client: PoolClient, table: AccountRecordTable, recordId: string): Promise<AccessResult> {
    const result = await client.query<{ user_profile_id: string | null; active: boolean }>(
      `select user_profile_id, active from ${table} where id = $1 for update`,
      [recordId],
    );
    const row = result.rows[0];

    if (!row?.user_profile_id) {
      throw new ApiError(404, 'NOT_FOUND', 'Registro no encontrado.');
    }

    if (!row.active) {
      throw new ApiError(409, 'INACTIVE', 'No se puede restablecer el acceso de un registro desactivado.');
    }

    return this.resetAccess(client, { profileId: row.user_profile_id, role: ROLE_BY_TABLE[table] });
  }

  async retireTeacherAccount(client: PoolClient, profileId: string): Promise<void> {
    await client.query(
      `update users_profiles
       set active = false, password_hash = null, legacy_password_hash = null, legacy_password_salt = null,
           first_access_enabled = false, sessions_revoked_at = date_trunc('second', now()), updated_at = now()
       where id = $1 and role = 'TEACHER'`,
      [profileId],
    );
    await this.closeSessionsAndLinks(client, profileId);
  }

  private async closeSessionsAndLinks(client: PoolClient, profileId: string): Promise<void> {
    await client.query(
      'update refresh_tokens set revoked_at = now() where user_profile_id = $1 and revoked_at is null',
      [profileId],
    );
    await client.query('update auth_tokens set used_at = now() where user_profile_id = $1 and used_at is null', [
      profileId,
    ]);
  }

  private async lockProfile(client: PoolClient, params: { profileId: string; role: UserRole }): Promise<ProfileRow> {
    const result = await client.query<ProfileRow>(
      `select email::text as email, role,
              (password_hash is not null or legacy_password_hash is not null) as has_password
       from users_profiles where id = $1 for update`,
      [params.profileId],
    );
    const profile = result.rows[0];

    if (!profile) {
      throw new ApiError(404, 'NOT_FOUND', 'Perfil de usuario no encontrado.');
    }

    if (profile.role !== params.role) {
      throw new ApiError(409, 'EMAIL_IN_USE', 'El correo ya está registrado en XRLAB con otro rol.');
    }

    return profile;
  }
}
