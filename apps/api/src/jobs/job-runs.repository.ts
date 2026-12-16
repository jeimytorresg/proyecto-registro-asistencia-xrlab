import type { Queryable } from '../notifications/notifications.types';

export type JobTrigger = 'CRON' | 'ADMIN';
export type JobStatus = 'RUNNING' | 'SUCCEEDED' | 'FAILED';

/** Una corrida `RUNNING` con más de esto murió sin cerrar (timeout de la función): se da por fallida. */
export const JOB_STALE_MINUTES = 15;
const UNIQUE_VIOLATION = '23505';
const ERROR_MAX = 1000;

export interface JobRunView {
  id: string;
  jobName: string;
  trigger: JobTrigger;
  status: JobStatus;
  startedAt: string;
  finishedAt: string | null;
  summary: Record<string, unknown> | null;
  error: string | null;
}

interface JobRunRow {
  id: string;
  job_name: string;
  trigger: JobTrigger;
  status: JobStatus;
  started_at: Date;
  finished_at: Date | null;
  summary: Record<string, unknown> | null;
  error: string | null;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === UNIQUE_VIOLATION;
}

async function insertRun(db: Queryable, jobName: string, trigger: JobTrigger): Promise<string | null> {
  try {
    const result = await db.query<{ id: string }>(
      `insert into job_runs (job_name, trigger) values ($1, $2) returning id`,
      [jobName, trigger],
    );

    return result.rows[0]?.id ?? null;
  } catch (error) {
    // El índice único parcial (una sola corrida RUNNING por job) hace de candado.
    if (isUniqueViolation(error)) {
      return null;
    }

    throw error;
  }
}

/**
 * Registra el inicio de una corrida y toma el candado del job. Si otra corrida sigue `RUNNING` hace más de
 * 15 min se da por muerta y se reintenta una vez. Devuelve `null` si el job ya está en curso.
 */
export async function startJobRun(db: Queryable, jobName: string, trigger: JobTrigger): Promise<string | null> {
  const id = await insertRun(db, jobName, trigger);

  if (id) {
    return id;
  }

  const stale = await db.query(
    `update job_runs set status = 'FAILED', finished_at = now(), error = $3
     where job_name = $1 and status = 'RUNNING' and started_at < now() - make_interval(mins => $2)`,
    [jobName, JOB_STALE_MINUTES, 'La corrida no terminó (se cortó la ejecución).'],
  );

  return (stale.rowCount ?? 0) > 0 ? insertRun(db, jobName, trigger) : null;
}

export async function finishJobRun(
  db: Queryable,
  id: string,
  status: Exclude<JobStatus, 'RUNNING'>,
  summary: Record<string, unknown>,
  error: string | null,
): Promise<void> {
  await db.query(
    `update job_runs set status = $2, finished_at = now(), summary = $3::jsonb, error = $4 where id = $1`,
    [id, status, JSON.stringify(summary), error ? error.slice(0, ERROR_MAX) : null],
  );
}

export async function listJobRuns(db: Queryable, jobName: string, limit: number): Promise<JobRunView[]> {
  const result = await db.query<JobRunRow>(
    `select id, job_name, trigger, status, started_at, finished_at, summary, error
     from job_runs where job_name = $1
     order by started_at desc
     limit $2`,
    [jobName, limit],
  );

  return result.rows.map((row) => ({
    id: row.id,
    jobName: row.job_name,
    trigger: row.trigger,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
    summary: row.summary,
    error: row.error,
  }));
}
