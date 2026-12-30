import pg from 'pg';
import { ACCOUNTS, DATABASE_URL } from './stack';

export const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

export async function runSql<Row extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<Row[]> {
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();

  try {
    return (await client.query<Row>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

export async function forgetLoginAttempts(): Promise<void> {
  await runSql('delete from auth_attempts');
}

export async function clearAttendance(): Promise<void> {
  await runSql(`truncate activities, attendance_sessions, qr_token_usages,
    student_schedule_blocks, student_schedules, notifications, auth_attempts cascade`);
}

export async function declareSchedule(days: number[], email: string = ACCOUNTS.student): Promise<void> {
  await runSql(
    `with declared as (
       insert into student_schedules (student_id, academic_period_id, weekly_minutes, declared_by_user_id)
       select s.id, p.id, 4200, s.user_profile_id
       from students s cross join academic_periods p
       where s.email = $1 and p.is_active
       returning id
     )
     insert into student_schedule_blocks (schedule_id, day_of_week, start_time, end_time)
     select declared.id, day, '00:00', '23:59' from declared cross join unnest($2::int[]) as day`,
    [email, days],
  );
}
