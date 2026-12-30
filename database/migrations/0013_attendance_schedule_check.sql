ALTER TABLE attendance_sessions
  ADD COLUMN IF NOT EXISTS entry_within_schedule BOOLEAN,
  ADD COLUMN IF NOT EXISTS schedule_observation TEXT,
  ADD COLUMN IF NOT EXISTS schedule_observation_at TIMESTAMPTZ;

ALTER TABLE attendance_sessions DROP CONSTRAINT IF EXISTS ck_schedule_observation_length;
ALTER TABLE attendance_sessions ADD CONSTRAINT ck_schedule_observation_length
  CHECK (schedule_observation IS NULL OR length(trim(schedule_observation)) BETWEEN 10 AND 1000);

ALTER TABLE attendance_sessions DROP CONSTRAINT IF EXISTS ck_schedule_observation_only_outside;
ALTER TABLE attendance_sessions ADD CONSTRAINT ck_schedule_observation_only_outside
  CHECK (schedule_observation IS NULL OR entry_within_schedule IS NOT DISTINCT FROM FALSE);

ALTER TABLE attendance_sessions DROP CONSTRAINT IF EXISTS ck_schedule_observation_date;
ALTER TABLE attendance_sessions ADD CONSTRAINT ck_schedule_observation_date
  CHECK ((schedule_observation IS NULL) = (schedule_observation_at IS NULL));

CREATE INDEX IF NOT EXISTS ix_attendance_pending_observation
  ON attendance_sessions (student_id, entry_at DESC)
  WHERE entry_within_schedule = FALSE AND schedule_observation IS NULL;

CREATE INDEX IF NOT EXISTS ix_attendance_outside_schedule
  ON attendance_sessions (academic_period_id, entry_at DESC)
  WHERE entry_within_schedule = FALSE;
