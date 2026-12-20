import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { NotificationRecipient } from '../notifications/notifications.types';

/**
 * Modo diario: días que se revisan hacia atrás (contando hoy). Un aviso nunca se repite (lo evita la clave de
 * cada uno), así que revisar varios días solo sirve para alcanzar un día en que el job no corrió.
 */
export const ABSENCE_LOOKBACK_DAYS = 3;
/** Líneas de estudiantes que caben en un resumen; el resto se cuenta ("y N más"). */
const DIGEST_LINES = 25;
const STUDENT_PATH = '/student';
const STAFF_PATH = '/admin/students';

interface TeacherRef {
  teacherId: string;
  userProfileId: string | null;
  email: string;
  firstName: string;
}

interface AbsenceRow {
  student_id: string;
  user_profile_id: string;
  first_name: string;
  last_name: string;
  /** Fecha local (`YYYY-MM-DD`) del día con horario sin entrada. */
  day: string;
  first_start: string;
  last_end: string;
  teachers: TeacherRef[];
  /** Primer día (`YYYY-MM-DD`) de la ventana revisada; en modo semanal identifica la semana. */
  window_start: string;
}

/**
 * Estudiantes con horario ese día y ninguna entrada. Parámetros: zona horaria, si es semanal y días hacia atrás.
 * - Diario: los últimos días, contando hoy; hoy solo cuenta cuando ya terminó su último bloque.
 * - Semanal: la última semana completa (lunes a domingo) anterior a la de hoy.
 * Lo que ya tiene aviso (`absence:<día>:<estudiante>` o `absence-week:<lunes>:<estudiante>`) no se repite.
 */
const ABSENCES_SQL = `
  with local as (
    select (now() at time zone $1)::date as today, (now() at time zone $1)::time as now_time
  ), win as (
    select
      case when $2::boolean then today - (extract(isodow from today)::int - 1) - 7
           else today - ($3::int - 1) end as start_day,
      case when $2::boolean then today - (extract(isodow from today)::int - 1) - 1
           else today end as end_day
    from local
  ), days as (
    select d::date as day
    from win, generate_series(win.start_day, win.end_day, interval '1 day') d
  )
  select s.id as student_id, s.user_profile_id, s.first_name, s.last_name,
         to_char(days.day, 'YYYY-MM-DD') as day,
         to_char(min(b.start_time), 'HH24:MI') as first_start,
         to_char(max(b.end_time), 'HH24:MI') as last_end,
         to_char(win.start_day, 'YYYY-MM-DD') as window_start,
         coalesce((
           select json_agg(json_build_object(
             'teacherId', t.id, 'userProfileId', t.user_profile_id,
             'email', t.institutional_email, 'firstName', t.first_name))
           from teacher_student_assignments ta
           join teachers t on t.id = ta.teacher_id
           where ta.student_id = s.id and ta.academic_period_id = p.id and ta.active and t.active
         ), '[]'::json) as teachers
  from local
  cross join win
  cross join academic_periods p
  join days on days.day between p.start_date and p.end_date
  join student_schedules sch
    on sch.academic_period_id = p.id and (sch.declared_at at time zone $1)::date < days.day
  join students s on s.id = sch.student_id
  join student_schedule_blocks b
    on b.schedule_id = sch.id and b.day_of_week = extract(isodow from days.day)::int
  where p.is_active
    and s.active
    and s.user_profile_id is not null
    and not exists (
      select 1 from attendance_sessions a
      where a.student_id = s.id and (a.entry_at at time zone $1)::date = days.day
    )
    and not exists (
      select 1 from notifications n
      where n.recipient_user_id = s.user_profile_id
        and n.dedupe_key = case
          when $2::boolean then 'absence-week:' || to_char(win.start_day, 'YYYY-MM-DD') || ':' || s.id
          else 'absence:' || to_char(days.day, 'YYYY-MM-DD') || ':' || s.id end
    )
  group by s.id, p.id, days.day, win.start_day, local.today, local.now_time
  having days.day < local.today or max(b.end_time) <= local.now_time
  order by days.day, s.last_name, s.first_name`;

export type AbsenceNoticesResult = {
  absences: number;
  studentNotices: number;
  teacherDigests: number;
  adminDigests: number;
};

/**
 * Aviso de inasistencia, semanal (`ABSENCE_NOTICE_FREQUENCY=WEEKLY`, lo normal) o diario (para pruebas).
 * El estudiante recibe un aviso con sus días sin asistencia; su docente asignado, un resumen por el panel y por
 * correo; y los administradores, un resumen global solo en el panel.
 * En modo semanal puede correr cualquier día: avisa de la última semana completa y no repite si ya avisó.
 */
@Injectable()
export class AbsenceNoticesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async run(): Promise<AbsenceNoticesResult> {
    const timeZone = this.config.get('APP_TIMEZONE', { infer: true });
    const weekly = this.config.get('ABSENCE_NOTICE_FREQUENCY', { infer: true }) === 'WEEKLY';

    return this.db.withTransaction(async (client) => {
      const absences = (await client.query<AbsenceRow>(ABSENCES_SQL, [timeZone, weekly, ABSENCE_LOOKBACK_DAYS])).rows;
      const result: AbsenceNoticesResult = { absences: absences.length, studentNotices: 0, teacherDigests: 0, adminDigests: 0 };

      if (absences.length === 0) {
        return result;
      }

      const byStudent = new Map<string, AbsenceRow[]>();

      for (const absence of absences) {
        const key = weekly ? absence.student_id : absenceKey(absence);

        byStudent.set(key, [...(byStudent.get(key) ?? []), absence]);
      }

      for (const rows of byStudent.values()) {
        const first = rows[0]!;
        const when = rows.map((row) => `${dayLabel(row.day)} (${row.first_start}–${row.last_end})`).join(', ');
        const created = await this.notifications.notify(client, {
          recipients: [{ userProfileId: first.user_profile_id, email: null }],
          type: 'DAILY_ABSENCE',
          title: weekly
            ? `No registraste asistencia ${rows.length === 1 ? 'un día' : `${rows.length} días`} la semana pasada`
            : `No registraste asistencia el ${dayLabel(first.day)}`,
          body:
            `Tenías horario ${when} y no hay una entrada registrada. ` +
            'Si asististe, avisa a tu docente para que lo revise.',
          linkPath: STUDENT_PATH,
          entity: { type: 'students', id: first.student_id },
          dedupeKey: weekly ? `absence-week:${first.window_start}:${first.student_id}` : absenceKey(first),
        });

        result.studentNotices += created.notificationsCreated;
      }

      const byTeacher = new Map<string, { teacher: TeacherRef; rows: AbsenceRow[] }>();

      for (const absence of absences) {
        for (const teacher of absence.teachers) {
          const entry = byTeacher.get(teacher.teacherId) ?? { teacher, rows: [] };

          entry.rows.push(absence);
          byTeacher.set(teacher.teacherId, entry);
        }
      }

      for (const { teacher, rows } of byTeacher.values()) {
        const recipient: NotificationRecipient = { userProfileId: teacher.userProfileId, email: teacher.email };

        await this.digest(client, [recipient], rows, `teacher:${teacher.teacherId}`, `Hola ${teacher.firstName}:`, weekly);
        result.teacherDigests += 1;
      }

      const admins = await client.query<{ id: string }>(
        `select id from users_profiles where role = 'ADMIN' and active`,
      );

      if (admins.rows.length > 0) {
        await this.digest(
          client,
          admins.rows.map((admin) => ({ userProfileId: admin.id, email: null })),
          absences,
          'admin',
          null,
          weekly,
        );
        result.adminDigests = admins.rows.length;
      }

      return result;
    });
  }

  /** Resumen único para varios destinatarios; la clave incluye qué ausencias trae, así que nunca repite el mismo. */
  private async digest(
    client: Parameters<NotificationsService['notify']>[0],
    recipients: NotificationRecipient[],
    rows: AbsenceRow[],
    audience: string,
    greeting: string | null,
    weekly: boolean,
  ): Promise<void> {
    const count = rows.length;
    const students = new Set(rows.map((row) => row.student_id)).size;
    const period = weekly ? ' la semana pasada' : '';
    const title =
      (students === 1 ? '1 estudiante sin asistencia' : `${students} estudiantes sin asistencia`) + period;
    const lines = rows.slice(0, DIGEST_LINES).map(
      (row) => `• ${row.first_name} ${row.last_name}: ${dayLabel(row.day)} (${row.first_start}–${row.last_end})`,
    );
    const more = count > DIGEST_LINES ? [`… y ${count - DIGEST_LINES} más.`] : [];
    const list = [...lines, ...more].join('\n');
    const intro = `No registraron entrada en los días de su horario${weekly ? ' de la semana pasada' : ''}:`;
    const fingerprint = createHash('sha256')
      .update(rows.map(absenceKey).sort().join('|'))
      .digest('hex')
      .slice(0, 24);

    await this.notifications.notify(client, {
      recipients,
      type: 'DAILY_ABSENCE_DIGEST',
      title,
      body: `${intro}\n${list}`,
      linkPath: STAFF_PATH,
      dedupeKey: `absence-digest:${audience}:${fingerprint}`,
      email: greeting
        ? {
            template: 'absence-digest',
            subject: `XRLAB: ${title}`,
            text: `${greeting}\n\n${intro}\n${list}\n\nRevisa el detalle en la sección Avisos de XRLAB.`,
          }
        : null,
    });
  }
}

function absenceKey(row: AbsenceRow): string {
  return `absence:${row.day}:${row.student_id}`;
}

/** "lunes 15/12" a partir de una fecha `YYYY-MM-DD` (el día de la semana no depende de la zona horaria). */
export function dayLabel(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const weekday = new Intl.DateTimeFormat('es', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, date)),
  );

  return `${weekday} ${String(date).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}
