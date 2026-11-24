import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { ApiError } from '../common/api-error';
import type { UserRole } from '../common/roles';

export interface EnsuredAccount {
  email: string;
  /** `true` mientras la persona no haya definido su contraseña desde el correo de invitación. */
  invitationPending: boolean;
}

/**
 * Sustituye a `ensureAuthAccount` de Firebase: el perfil en `users_profiles` ES la cuenta.
 * Solo verifica que el rol coincida y si la invitación sigue pendiente (aún sin contraseña).
 */
@Injectable()
export class AccountsService {
  async ensureAccount(client: PoolClient, params: { profileId: string; role: UserRole }): Promise<EnsuredAccount> {
    const result = await client.query<{ email: string; role: UserRole; pending: boolean }>(
      'select email::text as email, role, password_hash is null as pending from users_profiles where id = $1',
      [params.profileId],
    );
    const profile = result.rows[0];

    if (!profile) {
      throw new ApiError(404, 'NOT_FOUND', 'Perfil de usuario no encontrado.');
    }

    if (profile.role !== params.role) {
      throw new ApiError(409, 'EMAIL_IN_USE', 'El correo ya está registrado en XRLAB con otro rol.');
    }

    return { email: profile.email, invitationPending: profile.pending };
  }
}
