import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import type { UserRole } from '../common/roles';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';
import { MailService } from '../mail/mail.service';
import { AuthTokensRepository, type AuthTokenPurpose } from './auth-tokens.repository';
import { loginAttemptKey } from './login-attempts.service';
import { PasswordService } from './password.service';
import { hashOpaqueToken, TokenService } from './token.service';
import { UsersRepository, type UserWithCredentials } from './users.repository';

const MS_PER_HOUR = 3_600_000;
const LINK_PATH = '/set-password';

const MAIL_COPY: Record<AuthTokenPurpose, { subject: string; intro: string }> = {
  INVITE: {
    subject: 'Bienvenido a XRLAB: cree su contraseña',
    intro: 'Tiene una cuenta en XRLAB. Cree su contraseña con este enlace:',
  },
  RESET: {
    subject: 'XRLAB: restablecer contraseña',
    intro: 'Recibimos una solicitud para restablecer su contraseña. Use este enlace:',
  },
};

const LOCK_PROFILE_QUERY = `
  select
    profile.id, profile.email::text as email, profile.role,
    (profile.password_hash is null and profile.legacy_password_hash is null) as first_access,
    (profile.active and coalesce(student.active, true) and coalesce(teacher.active, true)) as active
  from users_profiles profile
  left join students student on student.user_profile_id = profile.id
  left join teachers teacher on teacher.user_profile_id = profile.id
  where profile.id = $1
  for update of profile
`;

const INVALID_LINK = (): ApiError =>
  new ApiError(400, 'AUTH_TOKEN_INVALID', 'El enlace no es válido o ya expiró. Solicite uno nuevo.');

interface LockedProfile {
  id: string;
  email: string;
  role: UserRole;
  first_access: boolean;
  active: boolean;
}

@Injectable()
export class PasswordLinkService {
  private readonly logger = new Logger(PasswordLinkService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly users: UsersRepository,
    private readonly tokensRepo: AuthTokensRepository,
    private readonly tokens: TokenService,
    private readonly passwords: PasswordService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async request(email: string): Promise<void> {
    try {
      const user = await this.users.findByEmail(email);

      if (user?.active) {
        await this.sendLink(user);
      }
    } catch (error) {
      this.logger.error(`No se pudo enviar el enlace de contraseña: ${describeError(error)}`);
    }
  }

  async complete(token: string, password: string, requestId: string): Promise<void> {
    const tokenHash = hashOpaqueToken(token);
    const ownerId = await this.tokensRepo.findAuthTokenOwner(tokenHash);

    if (!ownerId) {
      throw INVALID_LINK();
    }

    const passwordHash = await this.passwords.hash(password);

    await this.db.withTransaction(async (client) => {
      const profile = await this.lockProfile(client, ownerId);

      if (!profile?.active || !(await this.tokensRepo.consumeAuthToken(client, tokenHash))) {
        throw INVALID_LINK();
      }

      await this.replacePassword(client, profile.id, passwordHash);
      await client.query('delete from auth_attempts where key = $1', [loginAttemptKey(profile.email)]);

      if (profile.first_access) {
        await this.audit.record(client, {
          actorUserProfileId: profile.id,
          actorRole: profile.role,
          action: 'FIRST_ACCESS_COMPLETED',
          entityType: 'users_profiles',
          entityId: profile.id,
          newData: { email: profile.email, by: 'EMAIL_LINK' },
          requestId,
        });
      }
    });
  }

  private async lockProfile(client: PoolClient, id: string): Promise<LockedProfile | null> {
    const result = await client.query<LockedProfile>(LOCK_PROFILE_QUERY, [id]);

    return result.rows[0] ?? null;
  }

  private async replacePassword(client: PoolClient, profileId: string, passwordHash: string): Promise<void> {
    await client.query(
      `update users_profiles
       set password_hash = $2, legacy_password_hash = null, legacy_password_salt = null,
           first_access_enabled = false, sessions_revoked_at = date_trunc('second', now()), updated_at = now()
       where id = $1`,
      [profileId, passwordHash],
    );
    await this.tokensRepo.revokeAllForUser(client, profileId);
  }

  private async sendLink(user: UserWithCredentials): Promise<void> {
    const { token, hash } = this.tokens.generateOpaqueToken();
    const ttlHours = this.config.get('AUTH_TOKEN_TTL_HOURS', { infer: true });
    const purpose: AuthTokenPurpose = user.passwordHash || user.legacyPassword ? 'RESET' : 'INVITE';
    const issued = await this.tokensRepo.issueAuthToken({
      userProfileId: user.id,
      purpose,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + ttlHours * MS_PER_HOUR),
    });

    if (!issued) {
      return;
    }

    const copy = MAIL_COPY[purpose];
    const baseUrl = this.config.get('APP_BASE_URL', { infer: true }).replace(/\/+$/, '');
    const link = `${baseUrl}${LINK_PATH}?token=${encodeURIComponent(token)}`;

    try {
      await this.mail.send({
        to: user.email,
        subject: copy.subject,
        text: `Hola ${user.firstName},\n\n${copy.intro}\n${link}\n\nEl enlace vence en ${ttlHours} horas y solo puede usarse una vez. Si no lo pidió, ignore este correo.`,
      });
    } catch (error) {
      await this.tokensRepo.discardAuthToken(hash);
      throw error;
    }
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'error desconocido';
}
