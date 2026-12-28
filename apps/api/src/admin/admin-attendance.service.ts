import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { containsPattern } from '../common/sql-like';
import { DatabaseService } from '../database/database.service';
import { AdminAccessService } from './admin-access.service';
import type {
  AdminAttendanceRow,
  AttendanceListFilters,
  AttendanceListResult,
  DashboardSummary,
} from './admin.types';

const DEFAULT_MAX_LIMIT = 100;
const DASHBOARD_LATEST_ROWS = 10;
const MINUTES_PER_HOUR = 60;

interface AttendanceQueryRow {
  id: string;
  student_email: string;
  student_name: string;
  teacher_email: string | null;
  period_name: string;
  kiosk_code: string | null;
  entry_at: Date;
  exit_at: Date | null;
  duration_minutes: number | null;
  status: string;
  source: string;
  activities: Array<{ id: string; description: string }>;
  entry_within_schedule: boolean | null;
  schedule_observation: string | null;
}

const mapRow = (row: AttendanceQueryRow): AdminAttendanceRow => ({
  id: row.id,
  studentEmail: row.student_email,
  studentName: row.student_name,
  teacherEmail: row.teacher_email,
  periodName: row.period_name,
  kioskCode: row.kiosk_code,
  entryAt: row.entry_at.toISOString(),
  exitAt: row.exit_at?.toISOString() ?? null,
  durationMinutes: row.duration_minutes,
  status: row.status,
  source: row.source,
  activities: Array.isArray(row.activities) ? row.activities : [],
  entryWithinSchedule: row.entry_within_schedule,
  scheduleObservation: row.schedule_observation,
});

@Injectable()
export class AdminAttendanceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: AdminAccessService,
  ) {}

  /** `maxLimit` permite a la exportación pedir más filas que el listado interactivo. */
  async list(
    user: AuthenticatedUser,
    filters: AttendanceListFilters,
    maxLimit = DEFAULT_MAX_LIMIT,
  ): Promise<AttendanceListResult> {
    const teacherId = await this.access.teacherIdFor(user);
    const limit = Math.min(Math.max(filters.limit, 1), maxLimit);
    const offset = Math.max(filters.offset, 0);
    const { whereSql, values } = this.buildWhere(filters, teacherId);

    const fromSql = `from attendance_sessions attendance
      join students student on student.id = attendance.student_id
      join academic_periods period on period.id = attendance.academic_period_id
      left join teachers teacher on teacher.id = attendance.teacher_id
      left join kiosks kiosk on kiosk.id = attendance.kiosk_id`;

    const count = await this.db.query<{ total: string }>(
      `select count(*)::text as total ${fromSql} ${whereSql}`,
      values,
    );

    const pagedValues = [...values, limit, offset];
    const rows = await this.db.query<AttendanceQueryRow>(
      `select
         attendance.id,
         student.email::text as student_email,
         concat(student.first_name, ' ', student.last_name) as student_name,
         teacher.institutional_email::text as teacher_email,
         period.name as period_name,
         kiosk.code as kiosk_code,
         attendance.entry_at,
         attendance.exit_at,
         attendance.duration_minutes,
         attendance.status::text as status,
         attendance.source::text as source,
         attendance.entry_within_schedule,
         attendance.schedule_observation,
         coalesce(
           json_agg(json_build_object('id', activity.id, 'description', activity.description) order by activity.created_at)
             filter (where activity.id is not null),
           '[]'::json
         ) as activities
       ${fromSql}
       left join activities activity on activity.attendance_session_id = attendance.id
       ${whereSql}
       group by attendance.id, student.email, student.first_name, student.last_name,
                teacher.institutional_email, period.name, kiosk.code
       order by attendance.entry_at desc
       limit $${pagedValues.length - 1} offset $${pagedValues.length}`,
      pagedValues,
    );

    return { rows: rows.rows.map(mapRow), total: Number(count.rows[0]?.total ?? 0), limit, offset };
  }

  async dashboard(user: AuthenticatedUser): Promise<DashboardSummary> {
    const teacherId = await this.access.teacherIdFor(user);
    const accessSql = teacherId ? 'and attendance.teacher_id = $1' : '';
    // pg rechaza parámetros que la consulta no referencia: la zona horaria solo se envía a las que la usan.
    const tz = teacherId ? '$2' : '$1';
    const base = `from attendance_sessions attendance
      join academic_periods period on period.id = attendance.academic_period_id
      where period.is_active = true`;
    const metric = async (select: string, extra: string, usesTimezone = false): Promise<number> => {
      const values: unknown[] = teacherId ? [teacherId] : [];

      if (usesTimezone) {
        values.push(this.access.timezone);
      }

      const result = await this.db.query<{ value: string }>(
        `select ${select} as value ${base} ${extra} ${accessSql}`,
        values,
      );

      return Number(result.rows[0]?.value ?? 0);
    };
    const sameDay = (column: string): string =>
      `and (attendance.${column} at time zone ${tz})::date = (now() at time zone ${tz})::date`;

    const [studentsInside, entriesToday, exitsToday, incompleteSessions, totalMinutes, latest] = await Promise.all([
      metric('count(*)::text', `and attendance.status = 'OPEN'`),
      metric('count(*)::text', sameDay('entry_at'), true),
      metric('count(*)::text', `and attendance.exit_at is not null ${sameDay('exit_at')}`, true),
      metric('count(*)::text', `and attendance.status = 'INCOMPLETE_AUTO_VOIDED'`),
      metric('coalesce(sum(attendance.duration_minutes), 0)::text', `and attendance.status = 'COMPLETED'`),
      this.list(user, { limit: DASHBOARD_LATEST_ROWS, offset: 0 }),
    ]);

    return {
      studentsInside,
      entriesToday,
      exitsToday,
      incompleteSessions,
      totalHoursCurrentPeriod: Math.round((totalMinutes / MINUTES_PER_HOUR) * 100) / 100,
      latestRows: latest.rows,
    };
  }

  private buildWhere(filters: AttendanceListFilters, teacherId: string | null): { whereSql: string; values: unknown[] } {
    const values: unknown[] = [];
    const where: string[] = [];
    const add = (value: unknown): string => `$${values.push(value)}`;
    let tzRef: string | undefined;
    const tz = (): string => (tzRef ??= add(this.access.timezone));

    where.push(filters.periodId ? `attendance.academic_period_id = ${add(filters.periodId)}` : 'period.is_active = true');

    if (teacherId) {
      where.push(`attendance.teacher_id = ${add(teacherId)}`);
    }

    if (filters.status) {
      where.push(`attendance.status = ${add(filters.status)}`);
    }

    if (filters.source) {
      where.push(`attendance.source = ${add(filters.source)}`);
    }

    if (filters.scheduleFlag) {
      where.push('attendance.entry_within_schedule = false');
    }

    if (filters.scheduleFlag === 'PENDING_OBSERVATION') {
      where.push(`attendance.schedule_observation is null
        and attendance.status in ('OPEN', 'INCOMPLETE_AUTO_VOIDED')`);
    }

    if (filters.studentEmail) {
      const pattern = add(containsPattern(filters.studentEmail));
      where.push(`(
        student.email::text ilike ${pattern}
        or concat(student.first_name, ' ', student.last_name) ilike ${pattern}
        or student.university_code ilike ${pattern}
      )`);
    }

    if (filters.dateFrom) {
      where.push(`(attendance.entry_at at time zone ${tz()})::date >= ${add(filters.dateFrom)}::date`);
    }

    if (filters.dateTo) {
      where.push(`(attendance.entry_at at time zone ${tz()})::date <= ${add(filters.dateTo)}::date`);
    }

    return { whereSql: `where ${where.join('\n and ')}`, values };
  }
}
