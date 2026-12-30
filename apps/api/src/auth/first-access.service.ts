import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import type { UserRole } from '../common/roles';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';
import { PasswordService } from './password.service';

/** FIRST_ACCESS: debe crear su contraseña. PASSWORD: inicia sesión con su contraseña. */
export type AccessStatus = 'FIRST_ACCESS' | 'EMAIL_LINK' | 'PASSWORD';

interface AccessProfileRow {
  id: string;
  email: string;
  role: UserRole;
  eligible: boolean;
}

/**
 * Elegible para primer ingreso: habilitada desde el panel, todavía sin contraseña y activa. "Desactivar" en el
 * panel solo marca `students`/`teachers`, así que también se exige que su registro asociado esté activo.
 */
const ACCESS_PROFILE_QUERY = `
  select
    profile.id,
    profile.email::text as email,
    profile.role,
    (
      profile.first_access_enabled
      and profile.password_hash is null
      and profile.legacy_password_hash is null
      and profile.active
      and coalesce(student.active, true)
      and coalesce(teacher.active, true)
    ) as eligible
  from users_profiles profile
  left join students student on student.user_profile_id = profile.id
  left join teachers teacher on teacher.user_profile_id = profile.id
  where profile.email = $1
  limit 1
`;

const FIRST_ACCESS_UNAVAILABLE = (): ApiError =>
  new ApiError(
    409,
    'FIRST_ACCESS_UNAVAILABLE',
    'Esta cuenta no está habilitada para primer ingreso. Inicie sesión con su contraseña o contacte al administrador.',
  );

const LINK_REQUIRED = (): ApiError =>
  new ApiError(
    409,
    'FIRST_ACCESS_LINK_REQUIRED',
    'Esta cuenta crea su contraseña con un enlace que llega a su correo. Pídalo desde el inicio de sesión.',
  );

/** Primer ingreso (flujo de main): la cuenta registrada desde el panel crea su contraseña desde el login. */
@Injectable()
export class FirstAccessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Indica si el correo debe crear su contraseña o iniciar sesión. Los correos desconocidos, desactivados o ya
   * con contraseña responden PASSWORD para no revelar cuáles existen: el login fallará con el mensaje genérico.
   */
  async status(email: string): Promise<AccessStatus> {
    const result = await this.db.query<AccessProfileRow>(`${ACCESS_PROFILE_QUERY};`, [email]);

    const profile = result.rows[0];

    if (!profile?.eligible) {
      return 'PASSWORD';
    }

    return this.needsEmailLink(profile.role) ? 'EMAIL_LINK' : 'FIRST_ACCESS';
  }

  /** Guarda la contraseña de una cuenta elegible y cierra el primer ingreso. Después se inicia sesión con login. */
  async complete(email: string, password: string, requestId: string): Promise<{ email: string }> {
    // Lectura sin bloqueo: un correo no elegible se rechaza sin gastar CPU en argon2 ni abrir una transacción.
    const status = await this.status(email);

    if (status === 'EMAIL_LINK') {
      throw LINK_REQUIRED();
    }

    if (status !== 'FIRST_ACCESS') {
      throw FIRST_ACCESS_UNAVAILABLE();
    }

    // argon2 fuera de la transacción: no retiene una conexión del pool ni el bloqueo de la fila mientras calcula.
    const passwordHash = await this.passwords.hash(password);

    return this.db.withTransaction(async (client) => {
      const profile = await this.lockEligibleProfile(client, email);

      await client.query(
        `update users_profiles
         set password_hash = $2, first_access_enabled = false, updated_at = now()
         where id = $1`,
        [profile.id, passwordHash],
      );

      await this.audit.record(client, {
        actorUserProfileId: profile.id,
        actorRole: profile.role,
        action: 'FIRST_ACCESS_COMPLETED',
        entityType: 'users_profiles',
        entityId: profile.id,
        newData: { email: profile.email },
        requestId,
      });

      return { email: profile.email };
    });
  }

  /** `for update` serializa dos primeros ingresos simultáneos del mismo correo: el segundo ya no es elegible. */
  private async lockEligibleProfile(client: PoolClient, email: string): Promise<AccessProfileRow> {
    const result = await client.query<AccessProfileRow>(`${ACCESS_PROFILE_QUERY} for update of profile;`, [email]);
    const profile = result.rows[0];

    if (!profile?.eligible) {
      throw FIRST_ACCESS_UNAVAILABLE();
    }

    if (this.needsEmailLink(profile.role)) {
      throw LINK_REQUIRED();
    }

    return profile;
  }

  private needsEmailLink(role: UserRole): boolean {
    return role !== 'STUDENT' && this.config.get('STAFF_FIRST_ACCESS_BY_EMAIL', { infer: true });
  }
}
