-- Primer ingreso y cierre inmediato de sesiones (paridad con el flujo de main sobre Firebase Auth).

-- Primer ingreso: la persona crea su contraseña escribiendo solo su correo en el login. Solo se habilita
-- desde el panel (alta de estudiante o docente, o "restablecer acceso"). Las cuentas que ya existían
-- quedan en false: así nadie puede reclamar una cuenta ajena al pasar del login de Firebase al propio.
ALTER TABLE users_profiles
  ADD COLUMN IF NOT EXISTS first_access_enabled BOOLEAN NOT NULL DEFAULT false;

-- Los access tokens emitidos hasta esta marca (incluido su mismo segundo) dejan de valer aunque no hayan
-- vencido (restablecer acceso, contraseña nueva desde un enlace). Se guarda truncada al segundo, como el `iat` del JWT.
ALTER TABLE users_profiles
  ADD COLUMN IF NOT EXISTS sessions_revoked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_profiles_first_access
  ON users_profiles (email)
  WHERE first_access_enabled;
