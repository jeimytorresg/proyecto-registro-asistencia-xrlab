CREATE TABLE IF NOT EXISTS student_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id),
  academic_period_id UUID NOT NULL REFERENCES academic_periods(id),
  weekly_minutes INTEGER NOT NULL CHECK (weekly_minutes BETWEEN 30 AND 4200),
  declared_by_user_id UUID NOT NULL REFERENCES users_profiles(id),
  declared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  change_count SMALLINT NOT NULL DEFAULT 0 CHECK (change_count BETWEEN 0 AND 1),
  last_changed_by_user_id UUID REFERENCES users_profiles(id),
  last_changed_at TIMESTAMPTZ,
  last_change_reason TEXT CHECK (last_change_reason IS NULL OR length(trim(last_change_reason)) BETWEEN 5 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ux_student_schedule_period UNIQUE (student_id, academic_period_id),
  CONSTRAINT ck_schedule_change_consistency CHECK ((change_count = 0) = (last_changed_at IS NULL))
);
CREATE INDEX IF NOT EXISTS ix_student_schedules_period ON student_schedules (academic_period_id);

CREATE TABLE IF NOT EXISTS student_schedule_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id UUID NOT NULL REFERENCES student_schedules(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  CONSTRAINT ck_block_order CHECK (end_time > start_time),
  CONSTRAINT ck_block_min_length CHECK (end_time - start_time >= interval '30 minutes'),
  CONSTRAINT ux_block_start UNIQUE (schedule_id, day_of_week, start_time)
);

DROP TRIGGER IF EXISTS trg_student_schedules_updated_at ON student_schedules;
CREATE TRIGGER trg_student_schedules_updated_at BEFORE UPDATE ON student_schedules
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
