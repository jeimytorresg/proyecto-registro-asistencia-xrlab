import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { QrTokenService } from '../qr/qr-token.service';
import type { QrTokenPayload } from '../qr/qr-token.types';

export interface AttendanceScanResult {
  action: 'ENTRY_REGISTERED' | 'EXIT_REQUIRES_ACTIVITIES';
  attendanceSessionId: string;
  entryAt: string | null;
  message: string;
}

export interface AttendanceExitResult {
  action: 'EXIT_REGISTERED';
  attendanceSessionId: string;
  entryAt: string;
  exitAt: string;
  durationMinutes: number;
  activities: string[];
  message: string;
}

export interface AttendanceActor {
  userProfileId: string;
  requestId: string;
  clientInfo?: unknown;
}

interface StudentRow {
  id: string;
  active: boolean;
}
interface KioskRow {
  id: string;
  active: boolean;
}
interface KioskSessionRow {
  id: string;
  status: 'ACTIVE' | 'CLOSED' | 'EXPIRED';
}
interface OpenAttendanceRow {
  id: string;
  entry_at: Date;
}
interface CompletedAttendanceRow extends OpenAttendanceRow {
  exit_at: Date;
  duration_minutes: number;
}

const UNIQUE_VIOLATION = '23505';
const EXIT_INTENT_WINDOW = '10 minutes';

const hasPgCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

@Injectable()
export class AttendanceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly qr: QrTokenService,
  ) {}

  async scan(qrToken: string, actor: AttendanceActor): Promise<AttendanceScanResult> {
    const qrPayload = this.qr.verify(qrToken);

    try {
      return await this.db.withTransaction(async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');

        const { kiosk, kioskSession } = await this.loadQrContext(client, qrPayload);
        const student = await this.loadStudent(client, actor.userProfileId);
        const period = await this.loadActivePeriod(client);
        const teacherId = await this.loadAssignedTeacher(client, student.id, period);
        const open = await this.findOpenAttendance(client, student.id);
        const usage = { qrPayload, kioskId: kiosk.id, kioskSessionId: kioskSession.id, studentId: student.id };

        if (open) {
          await this.insertQrUsage(client, usage, 'EXIT_REQUIRES_ACTIVITIES', actor.requestId);
          await this.recordAudit(client, actor, 'ATTENDANCE_EXIT_REQUIRES_ACTIVITIES', open.id, {
            newData: { attendanceSessionId: open.id, qr: qrPayload, clientInfo: actor.clientInfo ?? null },
          });

          return {
            action: 'EXIT_REQUIRES_ACTIVITIES',
            attendanceSessionId: open.id,
            entryAt: open.entry_at.toISOString(),
            message: 'Tiene una entrada abierta. Registre las actividades para confirmar la salida.',
          } satisfies AttendanceScanResult;
        }

        const inserted = await client.query<OpenAttendanceRow>(
          `insert into attendance_sessions (
             student_id, academic_period_id, teacher_id, kiosk_id, entry_at, status, source, created_by_user_id
           )
           values ($1, $2, $3, $4, now(), 'OPEN', 'STUDENT_QR', $5)
           returning id, entry_at`,
          [student.id, period, teacherId, kiosk.id, actor.userProfileId],
        );
        const attendance = inserted.rows[0]!;

        await this.insertQrUsage(client, usage, 'ENTRY_REGISTERED', actor.requestId);
        await this.recordAudit(client, actor, 'ATTENDANCE_ENTRY_REGISTERED', attendance.id, {
          newData: {
            attendanceSessionId: attendance.id,
            entryAt: attendance.entry_at.toISOString(),
            qr: qrPayload,
            clientInfo: actor.clientInfo ?? null,
          },
        });

        return {
          action: 'ENTRY_REGISTERED',
          attendanceSessionId: attendance.id,
          entryAt: attendance.entry_at.toISOString(),
          message: 'Entrada registrada correctamente.',
        } satisfies AttendanceScanResult;
      });
    } catch (error) {
      if (hasPgCode(error, UNIQUE_VIOLATION)) {
        throw new ApiError(409, 'ATTENDANCE_ALREADY_OPEN', 'Ya existe una sesión abierta para este estudiante.');
      }

      throw error;
    }
  }

  async completeExit(
    input: { qrToken: string; attendanceSessionId: string; activities: string[] },
    actor: AttendanceActor,
  ): Promise<AttendanceExitResult> {
    const activities = input.activities.map((activity) => activity.trim()).filter((activity) => activity.length > 0);

    if (activities.length === 0) {
      throw new ApiError(422, 'ACTIVITY_REQUIRED', 'Debe registrar al menos una actividad para confirmar la salida.');
    }

    const qrPayload = this.qr.verify(input.qrToken, { allowExpired: true });

    return this.db.withTransaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');

      const { kiosk, kioskSession } = await this.loadQrContext(client, qrPayload);
      const student = await this.loadStudent(client, actor.userProfileId);
      const period = await this.loadActivePeriod(client);

      await this.loadAssignedTeacher(client, student.id, period);
      await this.assertExpiredQrHasRecentExitIntent(client, {
        qrPayload,
        kioskId: kiosk.id,
        kioskSessionId: kioskSession.id,
        studentId: student.id,
      });

      const openResult = await client.query<OpenAttendanceRow>(
        `select id, entry_at from attendance_sessions
         where id = $1 and student_id = $2 and status = 'OPEN' for update`,
        [input.attendanceSessionId, student.id],
      );
      const open = openResult.rows[0];

      if (!open) {
        throw new ApiError(409, 'NO_OPEN_SESSION', 'No existe una entrada abierta para confirmar la salida.');
      }

      const completedResult = await client.query<CompletedAttendanceRow>(
        `update attendance_sessions
         set exit_at = now(),
             duration_minutes = greatest(0, floor(extract(epoch from (now() - entry_at)) / 60)::integer),
             status = 'COMPLETED',
             updated_at = now()
         where id = $1 and student_id = $2 and status = 'OPEN'
         returning id, entry_at, exit_at, duration_minutes`,
        [input.attendanceSessionId, student.id],
      );
      const completed = completedResult.rows[0];

      if (!completed) {
        throw new ApiError(409, 'DB_CONFLICT_RETRY', 'Hubo un conflicto al registrar la salida. Intente nuevamente.');
      }

      await client.query(
        `insert into activities (attendance_session_id, description, created_at)
         select $1, description, now() from unnest($2::text[]) as description`,
        [completed.id, activities],
      );

      await this.insertQrUsage(
        client,
        { qrPayload, kioskId: kiosk.id, kioskSessionId: kioskSession.id, studentId: student.id },
        'EXIT_REGISTERED',
        actor.requestId,
      );
      await this.recordAudit(client, actor, 'ATTENDANCE_EXIT_REGISTERED', completed.id, {
        oldData: { attendanceSessionId: open.id, entryAt: open.entry_at.toISOString(), status: 'OPEN' },
        newData: {
          attendanceSessionId: completed.id,
          entryAt: completed.entry_at.toISOString(),
          exitAt: completed.exit_at.toISOString(),
          durationMinutes: completed.duration_minutes,
          activities,
          qr: qrPayload,
          clientInfo: actor.clientInfo ?? null,
        },
      });

      return {
        action: 'EXIT_REGISTERED',
        attendanceSessionId: completed.id,
        entryAt: completed.entry_at.toISOString(),
        exitAt: completed.exit_at.toISOString(),
        durationMinutes: completed.duration_minutes,
        activities,
        message: 'Salida registrada correctamente.',
      } satisfies AttendanceExitResult;
    });
  }

  private async loadQrContext(
    client: PoolClient,
    qrPayload: QrTokenPayload,
  ): Promise<{ kiosk: KioskRow; kioskSession: KioskSessionRow }> {
    const kioskResult = await client.query<KioskRow>('select id, active from kiosks where code = $1 for update', [
      qrPayload.kioskId,
    ]);
    const kiosk = kioskResult.rows[0];

    if (!kiosk?.active) {
      throw new ApiError(400, 'QR_KIOSK_INACTIVE', 'El QR pertenece a un kiosko inexistente o inactivo.');
    }

    const sessionResult = await client.query<KioskSessionRow>(
      'select id, status from kiosk_sessions where id = $1 and kiosk_id = $2 for update',
      [qrPayload.kioskSessionId, kiosk.id],
    );
    const kioskSession = sessionResult.rows[0];

    if (kioskSession?.status !== 'ACTIVE') {
      throw new ApiError(400, 'QR_SESSION_INACTIVE', 'La sesión de kiosko no está activa.');
    }

    return { kiosk, kioskSession };
  }

  private async loadStudent(client: PoolClient, userProfileId: string): Promise<StudentRow> {
    const result = await client.query<StudentRow>(
      'select id, active from students where user_profile_id = $1 for update',
      [userProfileId],
    );
    const student = result.rows[0];

    if (!student?.active) {
      throw new ApiError(403, 'STUDENT_INACTIVE', 'El estudiante no existe o está inactivo.');
    }

    return student;
  }

  /** Devuelve el id del periodo académico activo. */
  private async loadActivePeriod(client: PoolClient): Promise<string> {
    const result = await client.query<{ id: string }>('select id from academic_periods where is_active = true limit 1');
    const period = result.rows[0];

    if (!period) {
      throw new ApiError(400, 'ACTIVE_PERIOD_REQUIRED', 'No existe un periodo académico activo.');
    }

    return period.id;
  }

  /** Devuelve el id del docente asignado al estudiante en el periodo. */
  private async loadAssignedTeacher(client: PoolClient, studentId: string, periodId: string): Promise<string> {
    const result = await client.query<{ teacher_id: string }>(
      `select teacher_id from teacher_student_assignments
       where student_id = $1 and academic_period_id = $2 and active = true
       order by created_at desc limit 1`,
      [studentId, periodId],
    );
    const assignment = result.rows[0];

    if (!assignment) {
      throw new ApiError(
        403,
        'STUDENT_NOT_ASSIGNED',
        'El estudiante no tiene una asignación docente activa para el periodo actual.',
      );
    }

    return assignment.teacher_id;
  }

  private async findOpenAttendance(client: PoolClient, studentId: string): Promise<OpenAttendanceRow | undefined> {
    const result = await client.query<OpenAttendanceRow>(
      `select id, entry_at from attendance_sessions where student_id = $1 and status = 'OPEN' for update`,
      [studentId],
    );

    return result.rows[0];
  }

  private async assertExpiredQrHasRecentExitIntent(
    client: PoolClient,
    params: { qrPayload: QrTokenPayload; kioskId: string; kioskSessionId: string; studentId: string },
  ): Promise<void> {
    if (!this.qr.isPayloadExpired(params.qrPayload)) {
      return;
    }

    const result = await client.query(
      `select 1 from qr_token_usages
       where token_jti = $1 and kiosk_id = $2 and kiosk_session_id = $3 and student_id = $4
         and action_result = 'EXIT_REQUIRES_ACTIVITIES'
         and used_at >= now() - interval '${EXIT_INTENT_WINDOW}'
       limit 1`,
      [params.qrPayload.jti, params.kioskId, params.kioskSessionId, params.studentId],
    );

    if (result.rowCount === 0) {
      throw new ApiError(400, 'QR_EXPIRED', 'El QR expiró. Escanee nuevamente el QR vigente del kiosko.');
    }
  }

  private async insertQrUsage(
    client: PoolClient,
    params: { qrPayload: QrTokenPayload; kioskId: string; kioskSessionId: string; studentId: string },
    actionResult: string,
    requestId: string,
  ): Promise<void> {
    await client.query(
      `insert into qr_token_usages (
         token_jti, kiosk_id, kiosk_session_id, student_id, used_at, action_result, request_id
       )
       values ($1, $2, $3, $4, now(), $5, $6)
       on conflict (token_jti, student_id, action_result) do nothing`,
      [params.qrPayload.jti, params.kioskId, params.kioskSessionId, params.studentId, actionResult, requestId],
    );
  }

  private recordAudit(
    client: PoolClient,
    actor: AttendanceActor,
    action: string,
    entityId: string,
    data: { oldData?: unknown; newData: unknown },
  ): Promise<void> {
    return this.audit.record(client, {
      actorUserProfileId: actor.userProfileId,
      actorRole: 'STUDENT',
      action,
      entityType: 'attendance_sessions',
      entityId,
      oldData: data.oldData,
      newData: data.newData,
      requestId: actor.requestId,
      source: 'STUDENT_QR',
    });
  }
}
