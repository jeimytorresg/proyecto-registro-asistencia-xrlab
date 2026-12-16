-- Fase 5: contraseñas importadas de Firebase Auth (scrypt modificado, base64 tal como las da `auth:export`).
-- Se verifican en el primer login con los parámetros FIREBASE_HASH_* de la API y se reemplazan por argon2id
-- en password_hash; en ese momento estas dos columnas vuelven a NULL. Las carga la herramienta
-- `node dist/cli/import-firebase-users.js` (ver docs/MIGRACION-NEST.md).
ALTER TABLE users_profiles
  ADD COLUMN IF NOT EXISTS legacy_password_hash TEXT;

ALTER TABLE users_profiles
  ADD COLUMN IF NOT EXISTS legacy_password_salt TEXT;
