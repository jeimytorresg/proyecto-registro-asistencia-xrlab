-- Notificaciones en la app, cola de correo y registro del job diario (fase 3 de horarios y avances).
-- Solo agrega tablas: se puede correr antes del deploy sin afectar lo que ya funciona.

-- Aviso que cada persona ve en la campana del panel. `dedupe_key` evita repetir el mismo aviso
-- (p. ej. el cierre semanal corrido dos veces).
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES users_profiles(id),
  type TEXT NOT NULL CHECK (type IN (
    'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
    'WEEKLY_HOURS_DEFICIT',
    'WEEKLY_HOURS_DEFICIT_DIGEST',
    'REMOTE_PROGRESS_SUBMITTED',
    'REMOTE_PROGRESS_REVIEWED',
    'SCHEDULE_CHANGED'
  )),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  link_path TEXT CHECK (link_path IS NULL OR (
    link_path LIKE '/%' AND link_path NOT LIKE '//%' AND link_path !~ '[[:space:]]'
    AND strpos(link_path, chr(92)) = 0 AND length(link_path) <= 300
  )),
  entity_type TEXT CHECK (entity_type IS NULL OR length(entity_type) <= 60),
  entity_id UUID,
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 300),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ux_notifications_recipient_dedupe UNIQUE (recipient_user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS ix_notifications_unread
  ON notifications (recipient_user_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_notifications_recipient
  ON notifications (recipient_user_id, created_at DESC);

-- Correos pendientes. Se escriben en la misma transacción que el evento y se envían después
-- (en el momento si se puede, y si no, el job diario los reintenta).
CREATE TABLE IF NOT EXISTS email_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_email CITEXT NOT NULL,
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  body_text TEXT NOT NULL CHECK (length(body_text) BETWEEN 1 AND 20000),
  template TEXT NOT NULL CHECK (length(template) BETWEEN 1 AND 60),
  dedupe_key TEXT NOT NULL UNIQUE CHECK (length(dedupe_key) BETWEEN 1 AND 300),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT CHECK (last_error IS NULL OR length(last_error) <= 500),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_email_outbox_due ON email_outbox (next_attempt_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS ix_email_outbox_sending ON email_outbox (claimed_at) WHERE status = 'SENDING';
CREATE INDEX IF NOT EXISTS ix_email_outbox_sent ON email_outbox (sent_at) WHERE status = 'SENT';

-- Cada corrida del job diario (por cron o a mano desde el panel).
CREATE TABLE IF NOT EXISTS job_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name TEXT NOT NULL CHECK (length(job_name) BETWEEN 1 AND 60),
  trigger TEXT NOT NULL CHECK (trigger IN ('CRON', 'ADMIN')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED')),
  summary JSONB,
  error TEXT CHECK (error IS NULL OR length(error) <= 1000)
);
CREATE INDEX IF NOT EXISTS ix_job_runs_name_started ON job_runs (job_name, started_at DESC);
-- Candado del job: una sola corrida RUNNING por nombre. Sirve con el pooler de Neon (PgBouncer en modo
-- transacción), donde los advisory locks de sesión no son seguros.
CREATE UNIQUE INDEX IF NOT EXISTS ux_job_runs_one_running ON job_runs (job_name) WHERE status = 'RUNNING';
