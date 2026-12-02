-- Intentos fallidos de login por cuenta, compartidos entre instancias serverless (Vercel). El rate limit por IP
-- vive en la memoria de cada instancia y no frena un ataque distribuido contra un mismo correo.
-- key = sha256('login:' || correo): no se guardan correos en claro. Ver apps/api/src/auth/login-attempts.service.ts.
CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL
);

-- Para borrar de vez en cuando las ventanas vencidas: DELETE FROM auth_attempts WHERE window_started_at < now() - interval '1 day';
CREATE INDEX IF NOT EXISTS idx_auth_attempts_window ON auth_attempts (window_started_at);
