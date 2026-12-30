import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AdminAccessService } from '../admin/admin-access.service';
import type { PageResult } from '../admin/admin.types';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { loadActivePeriod } from '../common/academic-context';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { Queryable } from '../notifications/notifications.types';
import { type ScheduleBlock, weeklyMinutes } from './schedule-rules';
import {
  findPendingObservation,
  findScheduleForStudentPeriod,
  insertSchedule,
  listScheduleStatus,
  registerScheduleChange,
} from './schedules.repository';
import type { ChangeScheduleDto, DeclareScheduleDto, ScheduleListQuery } from './schedules.schemas';
import type { ScheduleStatusRow, StudentHome, StudentSchedule } from './schedules.types';

interface StudentRow {
  id: string;
  active: boolean;
  first_name: string;
  last_name: string;
  email: string;
  user_profile_id: string | null;
}

interface StaffActor {
  user: AuthenticatedUser;
  requestId: string;
}

const STUDENT_HOME_PATH = '/student';

@Injectable()
export class SchedulesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly access: AdminAccessService,
    private readonly notifications: NotificationsService,
  ) {}

  async home(userProfileId: string): Promise<StudentHome> {
    const student = await this.studentByProfile(this.db, userProfileId);
    const period = await this.db.query<{ id: string; name: string }>(
      'select id, name from academic_periods where is_active = true limit 1',
    );
    const row = period.rows[0];
    const activePeriod = row ? { id: row.id, name: row.name } : null;
    const schedule = activePeriod ? await findScheduleForStudentPeriod(this.db, student.id, activePeriod.id) : null;

    return {
      student: { id: student.id, firstName: student.first_name, lastName: student.last_name },
      activePeriod,
      schedule,
      scheduleRequired: activePeriod !== null && schedule === null,
      pendingObservation: await findPendingObservation(this.db, student.id),
    };
  }

  async declareOwn(userProfileId: string, dto: DeclareScheduleDto, requestId: string): Promise<StudentSchedule> {
    return this.db.withTransaction(async (client) => {
      const student = await this.studentByProfile(client, userProfileId, { forUpdate: true });
      const { id: periodId } = await loadActivePeriod(client);

      if (await findScheduleForStudentPeriod(client, student.id, periodId)) {
        throw new ApiError(
          409,
          'SCHEDULE_ALREADY_DECLARED',
          'Tu horario ya fue registrado. Solo el administrador o tu tutor pueden cambiarlo.',
        );
      }

      const scheduleId = await insertSchedule(client, {
        studentId: student.id,
        periodId,
        blocks: dto.blocks,
        declaredByUserId: userProfileId,
      });

      await this.audit.record(client, {
        actorUserProfileId: userProfileId,
        actorRole: 'STUDENT',
        action: 'SCHEDULE_DECLARED',
        entityType: 'student_schedules',
        entityId: scheduleId,
        newData: { studentId: student.id, periodId, blocks: dto.blocks, weeklyMinutes: weeklyMinutes(dto.blocks) },
        requestId,
      });

      return this.requireSchedule(client, student.id, periodId);
    });
  }

  async getForStudent(user: AuthenticatedUser, studentId: string): Promise<StudentSchedule | null> {
    const teacherId = await this.access.teacherIdFor(user);

    return this.db.withTransaction(async (client) => {
      await this.access.assertTeacherCanAccessStudent(client, teacherId, studentId);
      const { id: periodId } = await loadActivePeriod(client);

      return findScheduleForStudentPeriod(client, studentId, periodId);
    });
  }

  async changeByStaff(actor: StaffActor, studentId: string, dto: ChangeScheduleDto): Promise<StudentSchedule> {
    const teacherId = await this.access.teacherIdFor(actor.user);

    const { schedule, emailIds } = await this.db.withTransaction(async (client) => {
      await this.access.assertTeacherCanAccessStudent(client, teacherId, studentId);
      const student = await this.studentById(client, studentId);
      const { id: periodId } = await loadActivePeriod(client);
      const current = await findScheduleForStudentPeriod(client, studentId, periodId, { forUpdate: true });
      if (current) {
        await this.applyChange(client, actor, current, dto);
      } else {
        await this.createForStudent(client, actor, student.id, periodId, dto);
      }

      const saved = await this.requireSchedule(client, student.id, periodId);
      const notified = await this.notifyStudent(client, student, saved, current === null);

      return { schedule: saved, emailIds: notified };
    });

    await this.notifications.sendNow(emailIds);
    return schedule;
  }

  async listStatus(user: AuthenticatedUser, query: ScheduleListQuery): Promise<PageResult<ScheduleStatusRow>> {
    const teacherId = await this.access.teacherIdFor(user);
    const { id: periodId } = await this.db.withTransaction((client) => loadActivePeriod(client));

    return listScheduleStatus(this.db, periodId, teacherId, {
      missingOnly: query.missingOnly,
      studentEmail: query.studentEmail || undefined,
      limit: query.limit,
      offset: query.offset,
    });
  }

  private async applyChange(
    client: PoolClient,
    actor: StaffActor,
    current: StudentSchedule,
    dto: ChangeScheduleDto,
  ): Promise<string> {
    if (current.changesRemaining <= 0) {
      throw limitReached();
    }

    const changed = await registerScheduleChange(client, {
      scheduleId: current.id,
      blocks: dto.blocks,
      changedByUserId: actor.user.profile.id,
      reason: dto.reason,
    });

    if (!changed) {
      throw limitReached();
    }

    await this.audit.record(client, {
      actorUserProfileId: actor.user.profile.id,
      actorRole: actor.user.role,
      action: 'SCHEDULE_CHANGED',
      entityType: 'student_schedules',
      entityId: current.id,
      oldData: { blocks: current.blocks, weeklyMinutes: current.weeklyMinutes },
      newData: { blocks: dto.blocks, weeklyMinutes: weeklyMinutes(dto.blocks) },
      reason: dto.reason,
      requestId: actor.requestId,
    });

    return current.id;
  }

  private async createForStudent(
    client: PoolClient,
    actor: StaffActor,
    studentId: string,
    periodId: string,
    dto: ChangeScheduleDto,
  ): Promise<string> {
    const scheduleId = await insertSchedule(client, {
      studentId,
      periodId,
      blocks: dto.blocks,
      declaredByUserId: actor.user.profile.id,
    });

    await this.audit.record(client, {
      actorUserProfileId: actor.user.profile.id,
      actorRole: actor.user.role,
      action: 'SCHEDULE_DECLARED',
      entityType: 'student_schedules',
      entityId: scheduleId,
      newData: { studentId, periodId, blocks: dto.blocks, weeklyMinutes: weeklyMinutes(dto.blocks) },
      reason: dto.reason,
      requestId: actor.requestId,
    });

    return scheduleId;
  }

  private async notifyStudent(
    client: PoolClient,
    student: StudentRow,
    schedule: StudentSchedule,
    created: boolean,
  ): Promise<string[]> {
    const title = created ? 'Tu horario fue registrado' : 'Tu horario fue cambiado';
    const body =
      `${created ? 'Se registró' : 'Se cambió'} tu horario semanal de este ciclo ` +
      `(${formatHours(schedule.weeklyMinutes)} por semana). Revísalo en tu pantalla de asistencia.`;
    const result = await this.notifications.notify(client, {
      recipients: [{ userProfileId: student.user_profile_id, email: student.email }],
      type: 'SCHEDULE_CHANGED',
      title,
      body,
      linkPath: STUDENT_HOME_PATH,
      entity: { type: 'student_schedules', id: schedule.id },
      dedupeKey: `schedule:${schedule.id}:${created ? 'created' : `change-${schedule.changeCount}`}`,
      email: {
        template: 'schedule-changed',
        subject: `XRLAB: ${title.toLowerCase()}`,
        text: `Hola ${student.first_name}:\n\n${body}\n\n${describeBlocks(schedule.blocks)}`,
      },
    });

    return result.emailIds;
  }

  private async requireSchedule(client: PoolClient, studentId: string, periodId: string): Promise<StudentSchedule> {
    const schedule = await findScheduleForStudentPeriod(client, studentId, periodId);

    if (!schedule) {
      throw new ApiError(500, 'SCHEDULE_NOT_SAVED', 'No se pudo guardar el horario. Inténtalo de nuevo.');
    }

    return schedule;
  }

  private async studentByProfile(
    db: Queryable,
    userProfileId: string,
    options: { forUpdate?: boolean } = {},
  ): Promise<StudentRow> {
    const result = await db.query<StudentRow>(
      `select id, active, first_name, last_name, email, user_profile_id from students
       where user_profile_id = $1 ${options.forUpdate ? 'for update' : ''}`,
      [userProfileId],
    );

    return requireActive(result.rows[0]);
  }

  private async studentById(client: PoolClient, studentId: string): Promise<StudentRow> {
    const result = await client.query<StudentRow>(
      `select id, active, first_name, last_name, email, user_profile_id from students where id = $1 for update`,
      [studentId],
    );
    const student = result.rows[0];

    if (!student) {
      throw new ApiError(404, 'STUDENT_NOT_FOUND', 'No se encontró el estudiante.');
    }

    return student;
  }
}

function requireActive(student: StudentRow | undefined): StudentRow {
  if (!student?.active) {
    throw new ApiError(403, 'STUDENT_INACTIVE', 'El estudiante no existe o está inactivo.');
  }

  return student;
}

function limitReached(): ApiError {
  return new ApiError(
    409,
    'SCHEDULE_CHANGE_LIMIT_REACHED',
    'El horario de este estudiante ya se cambió una vez en este ciclo.',
  );
}

const DAY_NAMES = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

export function formatHours(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function describeBlocks(blocks: readonly ScheduleBlock[]): string {
  return blocks.map((block) => `${DAY_NAMES[block.dayOfWeek]}: ${block.startTime} a ${block.endTime}`).join('\n');
}
