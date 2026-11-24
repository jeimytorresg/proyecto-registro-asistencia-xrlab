import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { AccountsService } from './accounts.service';
import { AdminAccessService } from './admin-access.service';
import type { AdminActor, CatalogStudent } from './admin.types';
import type { SaveStudentDto } from './admin.schemas';

interface StudentRow {
  id: string;
  university_code: string;
  email: string;
  first_name: string;
  last_name: string;
  career_id: string | null;
  practice_type_id: string | null;
  active: boolean;
}

const STUDENT_RETURNING = 'id, university_code, email::text, first_name, last_name, career_id, practice_type_id, active';

const toCatalogStudent = (row: StudentRow): CatalogStudent => ({
  id: row.id,
  universityCode: row.university_code,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  careerId: row.career_id,
  practiceTypeId: row.practice_type_id,
  active: row.active,
});

@Injectable()
export class StudentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly access: AdminAccessService,
    private readonly accounts: AccountsService,
    private readonly auth: AuthService,
  ) {}

  async save(
    user: AuthenticatedUser,
    input: SaveStudentDto,
    actor: AdminActor,
  ): Promise<CatalogStudent & { invitationPending: boolean }> {
    const actorTeacherId = await this.access.teacherIdFor(user);
    const forcedTeacherId = actorTeacherId ?? input.teacherId ?? null;

    return this.db.withTransaction(async (client) => {
      await this.assertEmailNotOtherRole(client, input.email);

      const targetId = await this.resolveTargetId(client, actorTeacherId, input);
      const profileId = await this.upsertProfile(client, input);
      const student = targetId
        ? await this.updateStudent(client, targetId, profileId, input)
        : await this.insertStudent(client, profileId, input);
      const account = await this.accounts.ensureAccount(client, { profileId, role: 'STUDENT' });

      if (forcedTeacherId) {
        await this.assignToActivePeriod(client, forcedTeacherId, student.id);
      }

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: targetId ? 'STUDENT_UPDATED' : 'STUDENT_CREATED',
        entityType: 'students',
        entityId: student.id,
        newData: student,
        requestId: actor.requestId,
      });

      return { ...toCatalogStudent(student), invitationPending: account.invitationPending };
    });
  }

  async deactivate(user: AuthenticatedUser, id: string, actor: AdminActor): Promise<{ id: string; active: boolean }> {
    const actorTeacherId = await this.access.teacherIdFor(user);

    return this.db.withTransaction(async (client) => {
      await this.access.assertTeacherCanAccessStudent(client, actorTeacherId, id);

      const result = await client.query<{ id: string; active: boolean }>(
        'update students set active = false where id = $1 returning id, active',
        [id],
      );
      const row = result.rows[0];

      if (!row) {
        throw new ApiError(404, 'STUDENT_NOT_FOUND', 'El estudiante no existe.');
      }

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: 'STUDENT_DEACTIVATED',
        entityType: 'students',
        entityId: row.id,
        newData: row,
        requestId: actor.requestId,
      });

      return row;
    });
  }

  /** Envía el correo de invitación (ya no lo hace el cliente) y devuelve si la persona aún no tiene contraseña. */
  async sendInvitation(
    user: AuthenticatedUser,
    id: string,
    actor: AdminActor,
  ): Promise<{ email: string; invitationPending: boolean }> {
    const actorTeacherId = await this.access.teacherIdFor(user);

    const prepared = await this.db.withTransaction(async (client) => {
      await this.access.assertTeacherCanAccessStudent(client, actorTeacherId, id);

      const result = await client.query<{ user_profile_id: string | null; active: boolean }>(
        'select user_profile_id, active from students where id = $1',
        [id],
      );
      const row = result.rows[0];

      if (!row?.user_profile_id) {
        throw new ApiError(404, 'NOT_FOUND', 'Registro no encontrado.');
      }

      if (!row.active) {
        throw new ApiError(409, 'INACTIVE', 'No se puede invitar a un registro desactivado.');
      }

      const account = await this.accounts.ensureAccount(client, { profileId: row.user_profile_id, role: 'STUDENT' });

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: 'INVITATION_SENT',
        entityType: 'students',
        entityId: id,
        newData: { email: account.email },
        requestId: actor.requestId,
      });

      return { profileId: row.user_profile_id, account };
    });

    await this.auth.sendInvitation(prepared.profileId);

    return prepared.account;
  }

  /** Rechaza antes de escribir si el correo ya pertenece a un perfil con otro rol (p. ej. un ADMIN). */
  private async assertEmailNotOtherRole(client: PoolClient, email: string): Promise<void> {
    const result = await client.query<{ role: string }>('select role from users_profiles where email = $1', [email]);

    if (result.rows[0] && result.rows[0].role !== 'STUDENT') {
      throw new ApiError(409, 'EMAIL_IN_USE', 'El correo ya está registrado en XRLAB con otro rol.');
    }
  }

  /**
   * Decide qué estudiante se edita. Un ADMIN opera libremente. Un docente solo puede tocar estudiantes que tiene
   * asignados: si el código o el correo ya existen, debe ser uno suyo, y el correo no puede pertenecer a otro estudiante.
   */
  private async resolveTargetId(
    client: PoolClient,
    actorTeacherId: string | null,
    input: SaveStudentDto,
  ): Promise<string | undefined> {
    if (!actorTeacherId) {
      return input.id;
    }

    let targetId = input.id;

    if (!targetId) {
      const existing = await client.query<{ id: string }>(
        'select id from students where university_code = $1 or email = $2 limit 1',
        [input.universityCode, input.email],
      );
      targetId = existing.rows[0]?.id;
    }

    if (targetId) {
      await this.access.assertTeacherCanAccessStudent(client, actorTeacherId, targetId);
    }

    const clash = await client.query(
      `select 1 from users_profiles profile
       join students student on student.user_profile_id = profile.id
       where profile.email = $1 and ($2::uuid is null or student.id <> $2::uuid)
       limit 1`,
      [input.email, targetId ?? null],
    );

    if (clash.rowCount) {
      throw new ApiError(409, 'EMAIL_IN_USE', 'El correo ya pertenece a otro estudiante.');
    }

    return targetId;
  }

  private async upsertProfile(client: PoolClient, input: SaveStudentDto): Promise<string> {
    const result = await client.query<{ id: string }>(
      `insert into users_profiles (firebase_uid, email, role, first_name, last_name, active)
       values (concat('manual-student-', gen_random_uuid()::text), $1, 'STUDENT', $2, $3, coalesce($4, true))
       on conflict (email) do update set
         first_name = excluded.first_name, last_name = excluded.last_name,
         active = excluded.active, updated_at = now()
       returning id`,
      [input.email, input.firstName, input.lastName, input.active ?? true],
    );

    return result.rows[0]!.id;
  }

  private async updateStudent(client: PoolClient, id: string, profileId: string, input: SaveStudentDto): Promise<StudentRow> {
    const result = await client.query<StudentRow>(
      `update students set
         user_profile_id = $2, university_code = $3, email = $4, first_name = $5, last_name = $6,
         career_id = $7, practice_type_id = $8, active = $9, updated_at = now()
       where id = $1
       returning ${STUDENT_RETURNING}`,
      [
        id,
        profileId,
        input.universityCode,
        input.email,
        input.firstName,
        input.lastName,
        input.careerId ?? null,
        input.practiceTypeId ?? null,
        input.active ?? true,
      ],
    );
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'STUDENT_NOT_FOUND', 'El estudiante no existe.');
    }

    return row;
  }

  private async insertStudent(client: PoolClient, profileId: string, input: SaveStudentDto): Promise<StudentRow> {
    const result = await client.query<StudentRow>(
      `insert into students (
         user_profile_id, university_code, email, first_name, last_name, career_id, practice_type_id, active
       )
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (university_code) do update set
         user_profile_id = excluded.user_profile_id, email = excluded.email,
         first_name = excluded.first_name, last_name = excluded.last_name,
         career_id = excluded.career_id, practice_type_id = excluded.practice_type_id,
         active = excluded.active, updated_at = now()
       returning ${STUDENT_RETURNING}`,
      [
        profileId,
        input.universityCode,
        input.email,
        input.firstName,
        input.lastName,
        input.careerId ?? null,
        input.practiceTypeId ?? null,
        input.active ?? true,
      ],
    );

    return result.rows[0]!;
  }

  private async assignToActivePeriod(client: PoolClient, teacherId: string, studentId: string): Promise<void> {
    await client.query(
      `insert into teacher_student_assignments (teacher_id, student_id, academic_period_id, active)
       select $1, $2, id, true from academic_periods where is_active = true limit 1
       on conflict (teacher_id, student_id, academic_period_id) do update set active = true, updated_at = now()`,
      [teacherId, studentId],
    );
  }
}
