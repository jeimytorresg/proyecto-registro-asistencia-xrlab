import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { findSessionTeacher, type Tutor } from '../common/academic-context';
import { ApiError } from '../common/api-error';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import { evaluateEntry } from '../schedules/schedule-rules';
import { findScheduleForStudentPeriod } from '../schedules/schedules.repository';
import { loadActiveStudent, type StudentRow } from './attendance-student';
import { buildObservationNotice } from './observation-notice';

const OUTSIDE_SCHEDULE_PATH = '/admin/attendance?scheduleFlag=OUTSIDE';

export interface ObservationState {
  entry_within_schedule: boolean | null;
  schedule_observation: string | null;
}

export interface ObservationActor {
  userProfileId: string;
  requestId: string;
}

export interface ObservationSession {
  id: string;
  periodId: string;
  entryAt: Date;
}

export interface SubmitObservationResult {
  attendanceSessionId: string;
  teacherNotified: boolean;
}

export interface AttachedObservation {
  teacherNotified: boolean;
  emailIds: string[];
}

interface SessionRow extends ObservationState {
  id: string;
  academic_period_id: string;
  entry_at: Date;
}

export function isObservationPending(state: ObservationState): boolean {
  return state.entry_within_schedule === false && state.schedule_observation === null;
}

@Injectable()
export class AttendanceObservationService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async evaluate(client: PoolClient, studentId: string, periodId: string, entryAt: Date): Promise<boolean | null> {
    const schedule = await findScheduleForStudentPeriod(client, studentId, periodId);

    return schedule ? evaluateEntry(schedule.blocks, entryAt, this.timeZone).withinSchedule : null;
  }

  async submit(
    userProfileId: string,
    attendanceSessionId: string,
    observation: string,
    requestId: string,
  ): Promise<SubmitObservationResult> {
    const { teacherNotified, emailIds } = await this.db.withTransaction(async (client) => {
      const student = await loadActiveStudent(client, userProfileId);
      const session = await this.lockOwnSession(client, attendanceSessionId, student.id);

      return this.attach(client, { session, student, observation, actor: { userProfileId, requestId } });
    });

    await this.sendNow(emailIds);

    return { attendanceSessionId, teacherNotified };
  }

  async attach(
    client: PoolClient,
    input: {
      session: ObservationSession;
      student: StudentRow;
      observation: string;
      actor: ObservationActor;
    },
  ): Promise<AttachedObservation> {
    const { session, student, observation, actor } = input;

    await client.query(
      `update attendance_sessions
       set schedule_observation = $2, schedule_observation_at = now(), updated_at = now()
       where id = $1`,
      [session.id, observation],
    );
    await this.audit.record(client, {
      actorUserProfileId: actor.userProfileId,
      actorRole: 'STUDENT',
      action: 'ATTENDANCE_SCHEDULE_OBSERVATION',
      entityType: 'attendance_sessions',
      entityId: session.id,
      newData: { observation },
      requestId: actor.requestId,
    });

    const teacher = await findSessionTeacher(client, session.id);

    return {
      teacherNotified: teacher !== null,
      emailIds: teacher ? await this.notifyTeacher(client, session, student, teacher, observation) : [],
    };
  }

  sendNow(emailIds: readonly string[]): Promise<void> {
    return this.notifications.sendNow(emailIds);
  }

  private get timeZone(): string {
    return this.config.get('APP_TIMEZONE', { infer: true });
  }

  private async notifyTeacher(
    client: PoolClient,
    session: ObservationSession,
    student: StudentRow,
    teacher: Tutor,
    observation: string,
  ): Promise<string[]> {
    const schedule = await findScheduleForStudentPeriod(client, student.id, session.periodId);
    const notice = buildObservationNotice({
      studentName: `${student.first_name} ${student.last_name}`.trim(),
      teacherFirstName: teacher.firstName,
      entryAt: session.entryAt,
      timeZone: this.timeZone,
      blocks: schedule?.blocks ?? [],
      observation,
    });
    const result = await this.notifications.notify(client, {
      recipients: [{ userProfileId: teacher.userProfileId, email: teacher.email }],
      type: 'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
      title: notice.title,
      body: notice.body,
      linkPath: OUTSIDE_SCHEDULE_PATH,
      entity: { type: 'attendance_sessions', id: session.id },
      dedupeKey: `schedule-observation:${session.id}`,
      email: { template: 'schedule-observation', subject: `XRLAB: ${notice.title}`, text: notice.emailText },
    });

    return result.emailIds;
  }

  private async lockOwnSession(client: PoolClient, id: string, studentId: string): Promise<ObservationSession> {
    const result = await client.query<SessionRow>(
      `select id, academic_period_id, entry_at, entry_within_schedule, schedule_observation
       from attendance_sessions where id = $1 and student_id = $2 for update`,
      [id, studentId],
    );
    const session = result.rows[0];

    if (!session) {
      throw new ApiError(404, 'ATTENDANCE_NOT_FOUND', 'No encontramos ese registro de asistencia.');
    }

    if (session.schedule_observation !== null) {
      throw new ApiError(409, 'OBSERVATION_ALREADY_SUBMITTED', 'Ya escribiste el motivo de esta entrada.');
    }

    if (!isObservationPending(session)) {
      throw new ApiError(409, 'OBSERVATION_NOT_REQUIRED', 'Esta entrada no necesita un motivo.');
    }

    return { id: session.id, periodId: session.academic_period_id, entryAt: session.entry_at };
  }
}
