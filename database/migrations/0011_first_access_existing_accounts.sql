UPDATE users_profiles
SET first_access_enabled = true
WHERE role = 'STUDENT'
  AND password_hash IS NULL
  AND legacy_password_hash IS NULL
  AND first_access_enabled = false;
