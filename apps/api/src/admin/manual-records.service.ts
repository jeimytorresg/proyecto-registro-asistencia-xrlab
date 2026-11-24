import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { AdminAccessService } from './admin-access.service';
import type { ManualRecordDto } from './admin.schemas';
import type { AdminActor } from './admin.types';

interface ManualContext {
  studentId: string;
  teacherId: string | null;
  periodId: string;
  kioskId: string | null;
}

export interface ManualRecordResult {
  id: string;
  status: string;
  source: string;
  durationMinutes: number;
}

const DURATION_SQL = 'greatest(floor(extract(epoch from ($7::timestamptz - $6::timestamptz)) / 60)::int, 0)';

/** Alta y corrección manual de asistencias por ADMIN o docente (con motivo obligatorio y auditoría). */
@Injectable()
export class ManualRecordsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly access: AdminAccessService,
  ) {}

  async createOrCorrect(user: AuthenticatedUser, input: ManualRecordDto, actor: AdminActor): Promise<ManualRecordResult> {
    const entryAt = new Date(input.entryAt);
    const exitAt = new Date(input.exitAt);

    if (Number.isNaN(entryAt.getTime()) || Number.isNaN(exitAt.getTime())) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'Las fechas de entrada y salida no son válidas.');
    }

    if (exitAt.getTime() < entryAt.getTime()) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'La salida no puede ser anterior a la entrada.');
    }

    const source = user.role === 'ADMIN' ? 'ADMIN_MANUAL' : 'TEACHER_MANUAL';
    const actorTeacherId = await this.access.teacherIdFor(user);

    return this.db.withTransaction(async (client) => {
      await this.access.assertTeacherCanAccessStudent(client, actorTeacherId, input.studentId);

      const context = await this.resolveContext(client, input, actorTeacherId);
      const values = [
        context.studentId,
        context.periodId,
        context.teacherId,
        context.kioskId,
        entryAt.toISOString(),
        exitAt.toISOString(),
      ];
      let oldData: unknown;
      let attendanceId: string;

      if (input.attendanceSessionId) {
        attendanceId = input.attendanceSessionId;
        oldData = await this.correctExisting(client, attendanceId, values, source, input.reason, actor);
      } else {
        attendanceId = await this.insertNew(client, values, source, input.reason, actor);
      }

      await client.query(
        `insert into activities (attendance_session_id, description, created_at)
         select $1, description, now() from unnest($2::text[]) as description`,
        [attendanceId, input.activities],
      );

      const final = await client.query<{ id: string; status: string; source: string; duration_minutes: number }>(
        'select id, status::text, source::text, duration_minutes from attendance_sessions where id = $1',
        [attendanceId],
      );
      const row = final.rows[0]!;

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: input.attendanceSessionId ? 'ATTENDANCE_MANUAL_CORRECTED' : 'ATTENDANCE_MANUAL_CREATED',
        entityType: 'attendance_sessions',
        entityId: row.id,
        oldData,
        newData: { ...row, activities: input.activities },
        source,
        reason: input.reason,
        requestId: actor.requestId,
      });

      return { id: row.id, status: row.status, source: row.source, durationMinutes: row.duration_minutes };
    });
  }

  private async resolveContext(client: PoolClient, input: ManualRecordDto, actorTeacherId: string | null): Promise<ManualContext> {
    const student = await client.query('select 1 from students where id = $1 and active = true limit 1', [input.studentId]);

    if (student.rowCount === 0) {
      throw new ApiError(404, 'STUDENT_NOT_FOUND', 'El estudiante no existe o está inactivo.');
    }

    const period = input.academicPeriodId
      ? await client.query<{ id: string }>('select id from academic_periods where id = $1 limit 1', [input.academicPeriodId])
      : await client.query<{ id: string }>('select id from academic_periods where is_active = true limit 1');
    const periodId = period.rows[0]?.id;

    if (!periodId) {
      throw new ApiError(400, 'ACTIVE_PERIOD_REQUIRED', 'No existe un periodo académico válido.');
    }

    let teacherId = actorTeacherId ?? input.teacherId ?? null;

    if (!teacherId) {
      const assignment = await client.query<{ id: string }>(
        `select teacher_id as id from teacher_student_assignments
         where student_id = $1 and academic_period_id = $2 and active = true
         order by created_at desc limit 1`,
        [input.studentId, periodId],
      );
      teacherId = assignment.rows[0]?.id ?? null;
    }

    return { studentId: input.studentId, teacherId, periodId, kioskId: input.kioskId ?? null };
  }

  /** Corrige un registro existente y devuelve su estado anterior para la auditoría. */
  private async correctExisting(
    client: PoolClient,
    id: string,
    values: unknown[],
    source: string,
    reason: string,
    actor: AdminActor,
  ): Promise<unknown> {
    const old = await client.query('select * from attendance_sessions where id = $1 for update', [id]);

    if (!old.rows[0]) {
      throw new ApiError(404, 'ATTENDANCE_NOT_FOUND', 'El registro a corregir no existe.');
    }

    await client.query(
      `update attendance_sessions set
         student_id = $2, academic_period_id = $3, teacher_id = $4, kiosk_id = $5,
         entry_at = $6, exit_at = $7, duration_minutes = ${DURATION_SQL},
         status = 'MANUAL_CORRECTED', source = $8, manual_reason = $9,
         created_by_user_id = $10, updated_at = now()
       where id = $1`,
      [id, ...values, source, reason, actor.userProfileId],
    );
    await client.query('delete from activities where attendance_session_id = $1', [id]);

    return old.rows[0];
  }

  private async insertNew(client: PoolClient, values: unknown[], source: string, reason: string, actor: AdminActor): Promise<string> {
    const inserted = await client.query<{ id: string }>(
      `insert into attendance_sessions (
         student_id, academic_period_id, teacher_id, kiosk_id, entry_at, exit_at,
         duration_minutes, status, source, manual_reason, created_by_user_id
       )
       values ($1, $2, $3, $4, $5, $6,
         greatest(floor(extract(epoch from ($6::timestamptz - $5::timestamptz)) / 60)::int, 0),
         'MANUAL_CREATED', $7, $8, $9)
       returning id`,
      [...values, source, reason, actor.userProfileId],
    );

    return inserted.rows[0]!.id;
  }
}
