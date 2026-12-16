-- Errores de cámara y escaneo del QR reportados por el navegador del estudiante (fase 1 de horarios y avances).
-- Es telemetría para saber qué celulares o navegadores fallan; no se mezcla con audit_logs (que registra acciones
-- sobre entidades). Solo la lee el ADMIN y el job diario borra lo que tenga más de 90 días.
CREATE TABLE IF NOT EXISTS client_device_errors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_profile_id UUID NOT NULL REFERENCES users_profiles(id),
  student_id UUID REFERENCES students(id),
  context TEXT NOT NULL,
  error_name TEXT NOT NULL,
  error_message TEXT,
  browser_family TEXT NOT NULL,
  user_agent TEXT,
  platform TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_device_error_context CHECK (context IN (
    'CAMERA_START', 'CAMERA_PLAY', 'CAMERA_SWITCH', 'QR_DECODER', 'QR_DECODE_TIMEOUT', 'IMAGE_DECODE',
    'UNSUPPORTED_BROWSER'
  )),
  CONSTRAINT ck_device_error_name CHECK (length(error_name) BETWEEN 1 AND 100),
  CONSTRAINT ck_device_error_message CHECK (error_message IS NULL OR length(error_message) <= 1000),
  CONSTRAINT ck_device_error_browser CHECK (length(browser_family) BETWEEN 1 AND 40),
  CONSTRAINT ck_device_error_ua CHECK (user_agent IS NULL OR length(user_agent) <= 500),
  CONSTRAINT ck_device_error_platform CHECK (platform IS NULL OR length(platform) <= 100),
  CONSTRAINT ck_device_error_details_size CHECK (pg_column_size(details) <= 4096)
);

CREATE INDEX IF NOT EXISTS ix_device_errors_created ON client_device_errors (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_device_errors_user_created ON client_device_errors (user_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_device_errors_name_created ON client_device_errors (error_name, created_at DESC);
