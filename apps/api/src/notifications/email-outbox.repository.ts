import type { Queryable } from './notifications.types';

/** Intentos antes de dar el correo por perdido (`FAILED`). */
export const EMAIL_MAX_ATTEMPTS = 4;
/** Un correo `SENDING` por más de esto quedó colgado (la función murió a mitad de envío): vuelve a la cola. */
export const EMAIL_STALE_MINUTES = 10;
/** Sin proveedor de correo, los pendientes más viejos que esto se descartan (`SKIPPED`). */
export const EMAIL_NO_PROVIDER_GRACE_DAYS = 7;
const LAST_ERROR_MAX = 500;

export interface NewEmail {
  recipientEmail: string;
  subject: string;
  bodyText: string;
  template: string;
  dedupeKey: string;
}

export interface ClaimedEmail {
  id: string;
  recipientEmail: string;
  subject: string;
  bodyText: string;
  attempts: number;
}

interface ClaimedRow {
  id: string;
  recipient_email: string;
  subject: string;
  body_text: string;
  attempts: number;
}

/** Encola correos; los repetidos (misma `dedupe_key`) se ignoran. Devuelve los ids de los nuevos. */
export async function enqueueEmails(db: Queryable, rows: readonly NewEmail[]): Promise<string[]> {
  if (rows.length === 0) {
    return [];
  }

  const result = await db.query<{ id: string }>(
    `insert into email_outbox (recipient_email, subject, body_text, template, dedupe_key)
     select * from unnest($1::citext[], $2::text[], $3::text[], $4::text[], $5::text[])
     on conflict (dedupe_key) do nothing
     returning id`,
    [
      rows.map((row) => row.recipientEmail),
      rows.map((row) => row.subject),
      rows.map((row) => row.bodyText),
      rows.map((row) => row.template),
      rows.map((row) => row.dedupeKey),
    ],
  );

  return result.rows.map((row) => row.id);
}

/**
 * Toma hasta `limit` correos pendientes y los marca `SENDING` en una sola sentencia (su propia transacción
 * corta). `skip locked` evita que dos corridas tomen el mismo correo. Con `ids` solo considera esos.
 */
export async function claimDueEmails(
  db: Queryable,
  limit: number,
  ids: readonly string[] | null,
): Promise<ClaimedEmail[]> {
  const result = await db.query<ClaimedRow>(
    `update email_outbox set status = 'SENDING', claimed_at = now()
     where id in (
       select id from email_outbox
       where status = 'PENDING' and next_attempt_at <= now()
         and ($2::uuid[] is null or id = any($2::uuid[]))
       order by created_at
       limit $1
       for update skip locked
     )
     returning id, recipient_email, subject, body_text, attempts`,
    [limit, ids],
  );

  return result.rows.map((row) => ({
    id: row.id,
    recipientEmail: row.recipient_email,
    subject: row.subject,
    bodyText: row.body_text,
    attempts: row.attempts,
  }));
}

export async function markEmailSent(db: Queryable, id: string): Promise<void> {
  await db.query(
    `update email_outbox
     set status = 'SENT', sent_at = now(), attempts = attempts + 1, last_error = null, claimed_at = null
     where id = $1 and status = 'SENDING'`,
    [id],
  );
}

export async function markEmailSkipped(db: Queryable, id: string, reason: string): Promise<void> {
  await db.query(
    `update email_outbox set status = 'SKIPPED', last_error = $2, claimed_at = null
     where id = $1 and status = 'SENDING'`,
    [id, reason.slice(0, LAST_ERROR_MAX)],
  );
}

/**
 * Registra un envío fallido. Vuelve a la cola con espera creciente (15 min, 1 h, 6 h); al cuarto intento
 * queda `FAILED`. Devuelve el estado en que quedó.
 */
export async function markEmailRetry(db: Queryable, id: string, error: string): Promise<'PENDING' | 'FAILED'> {
  const result = await db.query<{ status: 'PENDING' | 'FAILED' }>(
    `update email_outbox
     set attempts = attempts + 1,
         last_error = $2,
         claimed_at = null,
         status = case when attempts + 1 >= $3 then 'FAILED' else 'PENDING' end,
         next_attempt_at = now() + make_interval(mins => case attempts when 0 then 15 when 1 then 60 else 360 end)
     where id = $1 and status = 'SENDING'
     returning status`,
    [id, error.slice(0, LAST_ERROR_MAX), EMAIL_MAX_ATTEMPTS],
  );

  return result.rows[0]?.status ?? 'PENDING';
}

/**
 * Sin proveedor de correo: los pendientes de más de 7 días se marcan `SKIPPED` (el aviso en el panel ya llegó).
 * Los recientes esperan, por si se configura Resend en estos días.
 */
export async function skipStaleEmailsWithoutProvider(db: Queryable, reason: string): Promise<number> {
  const result = await db.query(
    `update email_outbox set status = 'SKIPPED', last_error = $1
     where status = 'PENDING' and created_at < now() - make_interval(days => $2)`,
    [reason.slice(0, LAST_ERROR_MAX), EMAIL_NO_PROVIDER_GRACE_DAYS],
  );

  return result.rowCount ?? 0;
}

/** Devuelve a la cola los correos que quedaron `SENDING` por una ejecución que murió a mitad de envío. */
export async function releaseStaleEmails(db: Queryable): Promise<number> {
  const result = await db.query(
    `update email_outbox set status = 'PENDING', claimed_at = null
     where status = 'SENDING' and claimed_at < now() - make_interval(mins => $1)`,
    [EMAIL_STALE_MINUTES],
  );

  return result.rowCount ?? 0;
}

/**
 * Correos que ya cuentan para el tope de hoy: los enviados desde la medianoche (zona horaria de la app) y los que
 * están saliendo en este momento.
 */
export async function countEmailsUsedToday(db: Queryable, timeZone: string): Promise<number> {
  const result = await db.query<{ used: number }>(
    `select count(*)::int as used from email_outbox
     where status = 'SENDING'
        or (status = 'SENT' and sent_at >= (date_trunc('day', now() at time zone $1) at time zone $1))`,
    [timeZone],
  );

  return result.rows[0]?.used ?? 0;
}

/** Borra los correos ya resueltos (enviados, descartados o fallidos) más viejos que `days`. */
export async function purgeFinishedEmails(db: Queryable, days: number): Promise<number> {
  const result = await db.query(
    `delete from email_outbox
     where status in ('SENT', 'SKIPPED', 'FAILED') and created_at < now() - make_interval(days => $1)`,
    [days],
  );

  return result.rowCount ?? 0;
}
