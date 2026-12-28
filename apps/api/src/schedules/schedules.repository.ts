import type { PageResult } from '../admin/admin.types';
import { containsPattern } from '../common/sql-like';
import type { Queryable } from '../notifications/notifications.types';
import { type ScheduleBlock, weeklyMinutes } from './schedule-rules';
import {
  type PendingObservation,
  SCHEDULE_CHANGES_PER_PERIOD,
  type ScheduleStatusFilters,
  type ScheduleStatusRow,
  type StudentSchedule,
} from './schedules.types';

interface ScheduleRow {
  id: string;
  academic_period_id: string;
  weekly_minutes: number;
  blocks: ScheduleBlock[];
  declared_at: Date;
  declared_by_user_id: string;
  change_count: number;
  last_changed_at: Date | null;
  last_change_reason: string | null;
}

interface StatusRow {
  student_id: string;
  first_name: string;
  last_name: string;
  email: string;
  schedule_id: string | null;
  weekly_minutes: number | null;
  change_count: number | null;
  declared_at: Date | null;
}

export async function findScheduleForStudentPeriod(
  db: Queryable,
  studentId: string,
  periodId: string,
  options: { forUpdate?: boolean } = {},
): Promise<StudentSchedule | null> {
  const header = await db.query<Omit<ScheduleRow, 'blocks'>>(
    `select id, academic_period_id, weekly_minutes, declared_at, declared_by_user_id, change_count,
            last_changed_at, last_change_reason
     from student_schedules
     where student_id = $1 and academic_period_id = $2
     ${options.forUpdate ? 'for update' : ''}`,
    [studentId, periodId],
  );
  const row = header.rows[0];

  if (!row) {
    return null;
  }

  const blocks = await db.query<ScheduleBlock>(
    `select day_of_week as "dayOfWeek", to_char(start_time, 'HH24:MI') as "startTime",
            to_char(end_time, 'HH24:MI') as "endTime"
     from student_schedule_blocks where schedule_id = $1
     order by day_of_week, start_time`,
    [row.id],
  );

  return toSchedule({ ...row, blocks: blocks.rows });
}

export async function insertSchedule(
  db: Queryable,
  input: { studentId: string; periodId: string; blocks: readonly ScheduleBlock[]; declaredByUserId: string },
): Promise<string> {
  const result = await db.query<{ id: string }>(
    `insert into student_schedules (student_id, academic_period_id, weekly_minutes, declared_by_user_id)
     values ($1, $2, $3, $4)
     returning id`,
    [input.studentId, input.periodId, weeklyMinutes(input.blocks), input.declaredByUserId],
  );
  const id = result.rows[0]!.id;

  await insertBlocks(db, id, input.blocks);
  return id;
}

export async function registerScheduleChange(
  db: Queryable,
  input: { scheduleId: string; blocks: readonly ScheduleBlock[]; changedByUserId: string; reason: string },
): Promise<boolean> {
  const result = await db.query(
    `update student_schedules
     set change_count = change_count + 1, weekly_minutes = $2, last_changed_by_user_id = $3,
         last_changed_at = now(), last_change_reason = $4
     where id = $1 and change_count < $5`,
    [input.scheduleId, weeklyMinutes(input.blocks), input.changedByUserId, input.reason, SCHEDULE_CHANGES_PER_PERIOD],
  );

  if ((result.rowCount ?? 0) === 0) {
    return false;
  }

  await db.query('delete from student_schedule_blocks where schedule_id = $1', [input.scheduleId]);
  await insertBlocks(db, input.scheduleId, input.blocks);
  return true;
}

export async function listScheduleStatus(
  db: Queryable,
  periodId: string,
  teacherId: string | null,
  filters: ScheduleStatusFilters,
): Promise<PageResult<ScheduleStatusRow>> {
  const where = [
    'st.active = true',
    `($2::uuid is null or exists (
       select 1 from teacher_student_assignments a
       where a.student_id = st.id and a.teacher_id = $2 and a.academic_period_id = $1 and a.active = true))`,
    '($3::text is null or st.email ilike $3)',
    '($4::boolean = false or s.id is null)',
  ].join(' and ');
  const params = [periodId, teacherId, filters.studentEmail ? containsPattern(filters.studentEmail) : null];
  const from = `from students st
     left join student_schedules s on s.student_id = st.id and s.academic_period_id = $1
     where ${where}`;

  const total = await db.query<{ total: number }>(`select count(*)::int as total ${from}`, [
    ...params,
    filters.missingOnly,
  ]);
  const page = await db.query<StatusRow>(
    `select st.id as student_id, st.first_name, st.last_name, st.email, s.id as schedule_id, s.weekly_minutes,
            s.change_count, s.declared_at
     ${from}
     order by st.last_name, st.first_name
     limit $5 offset $6`,
    [...params, filters.missingOnly, filters.limit, filters.offset],
  );

  return {
    rows: page.rows.map((row) => ({
      studentId: row.student_id,
      studentName: `${row.first_name} ${row.last_name}`.trim(),
      email: row.email,
      hasSchedule: row.schedule_id !== null,
      weeklyMinutes: row.weekly_minutes,
      changeCount: row.change_count,
      declaredAt: row.declared_at?.toISOString() ?? null,
    })),
    total: total.rows[0]?.total ?? 0,
    limit: filters.limit,
    offset: filters.offset,
  };
}

export async function findPendingObservation(db: Queryable, studentId: string): Promise<PendingObservation | null> {
  const result = await db.query<{ id: string; entry_at: Date }>(
    `select id, entry_at from attendance_sessions
     where student_id = $1 and entry_within_schedule = false and schedule_observation is null
       and status in ('OPEN', 'INCOMPLETE_AUTO_VOIDED')
     order by entry_at desc limit 1`,
    [studentId],
  );
  const row = result.rows[0];

  return row ? { attendanceSessionId: row.id, entryAt: row.entry_at.toISOString() } : null;
}

async function insertBlocks(db: Queryable, scheduleId: string, blocks: readonly ScheduleBlock[]): Promise<void> {
  await db.query(
    `insert into student_schedule_blocks (schedule_id, day_of_week, start_time, end_time)
     select $1, day, start_at::time, end_at::time
     from unnest($2::smallint[], $3::text[], $4::text[]) as b(day, start_at, end_at)`,
    [
      scheduleId,
      blocks.map((block) => block.dayOfWeek),
      blocks.map((block) => block.startTime),
      blocks.map((block) => block.endTime),
    ],
  );
}

function toSchedule(row: ScheduleRow): StudentSchedule {
  return {
    id: row.id,
    periodId: row.academic_period_id,
    weeklyMinutes: row.weekly_minutes,
    blocks: row.blocks.map((block) => ({ ...block, dayOfWeek: Number(block.dayOfWeek) })),
    declaredAt: row.declared_at.toISOString(),
    declaredByUserId: row.declared_by_user_id,
    changeCount: row.change_count,
    changesRemaining: Math.max(0, SCHEDULE_CHANGES_PER_PERIOD - row.change_count),
    lastChangedAt: row.last_changed_at?.toISOString() ?? null,
    lastChangeReason: row.last_change_reason,
  };
}
