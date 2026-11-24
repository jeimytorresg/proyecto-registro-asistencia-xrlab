import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { AccountsService } from './accounts.service';
import type { SaveTeacherDto } from './admin.schemas';
import type { AdminActor, CatalogTeacher } from './admin.types';

interface TeacherRow {
  id: string;
  institutional_email: string;
  first_name: string;
  last_name: string;
  active: boolean;
}

const TEACHER_RETURNING = 'id, institutional_email::text, first_name, last_name, active';

const toCatalogTeacher = (row: TeacherRow): CatalogTeacher => ({
  id: row.id,
  institutionalEmail: row.institutional_email,
  firstName: row.first_name,
  lastName: row.last_name,
  active: row.active,
});

/** Gestión de docentes. Las rutas que lo usan ya exigen rol ADMIN (`@Auth('ADMIN')`). */
@Injectable()
export class TeachersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly accounts: AccountsService,
    private readonly auth: AuthService,
  ) {}

  async save(input: SaveTeacherDto, actor: AdminActor): Promise<CatalogTeacher & { invitationPending: boolean }> {
    return this.db.withTransaction(async (client) => {
      const profileId = await this.upsertProfile(client, input);
      const teacher = input.id
        ? await this.updateTeacher(client, input.id, profileId, input)
        : await this.insertTeacher(client, profileId, input);
      const account = await this.accounts.ensureAccount(client, { profileId, role: 'TEACHER' });

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: input.id ? 'TEACHER_UPDATED' : 'TEACHER_CREATED',
        entityType: 'teachers',
        entityId: teacher.id,
        newData: teacher,
        requestId: actor.requestId,
      });

      return { ...toCatalogTeacher(teacher), invitationPending: account.invitationPending };
    });
  }

  async deactivate(id: string, actor: AdminActor): Promise<{ id: string; active: boolean }> {
    return this.db.withTransaction(async (client) => {
      const result = await client.query<{ id: string; active: boolean }>(
        'update teachers set active = false where id = $1 returning id, active',
        [id],
      );
      const row = result.rows[0];

      if (!row) {
        throw new ApiError(404, 'TEACHER_NOT_FOUND', 'El docente no existe.');
      }

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: 'TEACHER_DEACTIVATED',
        entityType: 'teachers',
        entityId: row.id,
        newData: row,
        requestId: actor.requestId,
      });

      return row;
    });
  }

  async sendInvitation(id: string, actor: AdminActor): Promise<{ email: string; invitationPending: boolean }> {
    const prepared = await this.db.withTransaction(async (client) => {
      const result = await client.query<{ user_profile_id: string | null; active: boolean }>(
        'select user_profile_id, active from teachers where id = $1',
        [id],
      );
      const row = result.rows[0];

      if (!row?.user_profile_id) {
        throw new ApiError(404, 'NOT_FOUND', 'Registro no encontrado.');
      }

      if (!row.active) {
        throw new ApiError(409, 'INACTIVE', 'No se puede invitar a un registro desactivado.');
      }

      const account = await this.accounts.ensureAccount(client, { profileId: row.user_profile_id, role: 'TEACHER' });

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: 'INVITATION_SENT',
        entityType: 'teachers',
        entityId: id,
        newData: { email: account.email },
        requestId: actor.requestId,
      });

      return { profileId: row.user_profile_id, account };
    });

    await this.auth.sendInvitation(prepared.profileId);

    return prepared.account;
  }

  private async upsertProfile(client: PoolClient, input: SaveTeacherDto): Promise<string> {
    const result = await client.query<{ id: string }>(
      `insert into users_profiles (firebase_uid, email, role, first_name, last_name, active)
       values (concat('manual-teacher-', gen_random_uuid()::text), $1, 'TEACHER', $2, $3, $4)
       on conflict (email) do update set
         first_name = excluded.first_name, last_name = excluded.last_name,
         active = excluded.active, updated_at = now()
       returning id`,
      [input.institutionalEmail, input.firstName, input.lastName, input.active ?? true],
    );

    return result.rows[0]!.id;
  }

  private async updateTeacher(client: PoolClient, id: string, profileId: string, input: SaveTeacherDto): Promise<TeacherRow> {
    const result = await client.query<TeacherRow>(
      `update teachers set
         user_profile_id = $2, institutional_email = $3, first_name = $4, last_name = $5,
         active = $6, updated_at = now()
       where id = $1
       returning ${TEACHER_RETURNING}`,
      [id, profileId, input.institutionalEmail, input.firstName, input.lastName, input.active ?? true],
    );
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'TEACHER_NOT_FOUND', 'El docente no existe.');
    }

    return row;
  }

  private async insertTeacher(client: PoolClient, profileId: string, input: SaveTeacherDto): Promise<TeacherRow> {
    const result = await client.query<TeacherRow>(
      `insert into teachers (user_profile_id, institutional_email, first_name, last_name, active)
       values ($1, $2, $3, $4, $5)
       on conflict (institutional_email) do update set
         user_profile_id = excluded.user_profile_id, first_name = excluded.first_name,
         last_name = excluded.last_name, active = excluded.active, updated_at = now()
       returning ${TEACHER_RETURNING}`,
      [profileId, input.institutionalEmail, input.firstName, input.lastName, input.active ?? true],
    );

    return result.rows[0]!;
  }
}
