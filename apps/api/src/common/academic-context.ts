import type { PoolClient } from 'pg';
import { ApiError } from './api-error';

/** Docente tutor de un estudiante en un periodo, con lo necesario para avisarle. */
export interface Tutor {
  teacherId: string;
  userProfileId: string | null;
  email: string;
  firstName: string;
  lastName: string;
}

/** Admin activo que puede recibir avisos. */
export interface AdminRecipient {
  userProfileId: string;
  email: string;
  firstName: string;
}

interface ActivePeriodRow {
  id: string;
  tx_now: Date | null;
}

interface TutorRow {
  teacher_id: string;
  user_profile_id: string | null;
  institutional_email: string;
  first_name: string;
  last_name: string;
}

/**
 * Periodo académico activo y la hora de la transacción (`now()` es la misma para todo el `insert` que siga,
 * así la evaluación contra el horario usa exactamente la hora que queda guardada).
 */
export async function loadActivePeriod(client: PoolClient): Promise<{ id: string; txNow: Date }> {
  const result = await client.query<ActivePeriodRow>(
    'select id, now() as tx_now from academic_periods where is_active = true limit 1',
  );
  const period = result.rows[0];

  if (!period) {
    throw new ApiError(400, 'ACTIVE_PERIOD_REQUIRED', 'No existe un periodo académico activo.');
  }

  return { id: period.id, txNow: period.tx_now ?? new Date() };
}

export async function findSessionTeacher(client: PoolClient, attendanceSessionId: string): Promise<Tutor | null> {
  const result = await client.query<TutorRow>(
    `select t.id as teacher_id, t.user_profile_id, t.institutional_email, t.first_name, t.last_name
     from attendance_sessions attendance
     join teachers t on t.id = attendance.teacher_id
     where attendance.id = $1 and t.active = true`,
    [attendanceSessionId],
  );

  return result.rows[0] ? toTutor(result.rows[0]) : null;
}

/** Tutor del estudiante en el periodo (la asignación activa más reciente), o `null` si no tiene. */
export async function findTutor(client: PoolClient, studentId: string, periodId: string): Promise<Tutor | null> {
  const result = await client.query<TutorRow>(
    `select t.id as teacher_id, t.user_profile_id, t.institutional_email, t.first_name, t.last_name
     from teacher_student_assignments a
     join teachers t on t.id = a.teacher_id
     where a.student_id = $1 and a.academic_period_id = $2 and a.active = true
     order by a.created_at desc limit 1`,
    [studentId, periodId],
  );

  return result.rows[0] ? toTutor(result.rows[0]) : null;
}

function toTutor(row: TutorRow): Tutor {
  return {
    teacherId: row.teacher_id,
    userProfileId: row.user_profile_id,
    email: row.institutional_email,
    firstName: row.first_name,
    lastName: row.last_name,
  };
}

/** Como `findTutor`, pero el estudiante debe tener tutor para registrar asistencia. */
export async function requireTutor(client: PoolClient, studentId: string, periodId: string): Promise<Tutor> {
  const tutor = await findTutor(client, studentId, periodId);

  if (!tutor) {
    throw new ApiError(
      403,
      'STUDENT_NOT_ASSIGNED',
      'El estudiante no tiene una asignación docente activa para el periodo actual.',
    );
  }

  return tutor;
}

/** Admins activos (destinatarios de los resúmenes globales). */
export async function findActiveAdmins(client: PoolClient): Promise<AdminRecipient[]> {
  const result = await client.query<{ id: string; email: string; first_name: string }>(
    `select id, email, first_name from users_profiles where role = 'ADMIN' and active = true order by created_at`,
  );

  return result.rows.map((row) => ({ userProfileId: row.id, email: row.email, firstName: row.first_name }));
}
