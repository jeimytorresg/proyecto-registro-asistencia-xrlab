// Solo desarrollo: fija la contraseña de los usuarios sembrados (database/seeds/0002_seed_dev_users.sql)
// para poder iniciar sesión en la API propia y ejecutar los scripts pcN-verify.
// Uso: DATABASE_URL=... node scripts/seed-dev-passwords.mjs
import * as argon2 from 'argon2';
import pg from 'pg';

const DEV_PASSWORD = 'Xrlab.Dev.2026!';
const DEV_EMAILS = ['admin@xrlab.test', 'docente@xrlab.test', 'estudiante@xrlab.test'];

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('Falta DATABASE_URL.');
  process.exit(1);
}

if (/neon\.tech/i.test(databaseUrl)) {
  console.error('Rechazado: este script es solo para una base de datos local de desarrollo.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: databaseUrl });

try {
  await client.connect();
  const passwordHash = await argon2.hash(DEV_PASSWORD, { type: argon2.argon2id });
  const { rows } = await client.query(
    'UPDATE users_profiles SET password_hash = $1 WHERE email = ANY($2::citext[]) RETURNING email',
    [passwordHash, DEV_EMAILS],
  );

  console.log(`Contraseña de desarrollo asignada a: ${rows.map((row) => row.email).join(', ') || '(ninguno)'}`);

  if (rows.length !== DEV_EMAILS.length) {
    console.error('Faltan usuarios: ejecute antes `npm run database:seed:users`.');
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
