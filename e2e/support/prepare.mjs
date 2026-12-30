import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const E2E_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = join(E2E_DIR, '..');
const DATABASE_URL = 'postgresql://xrlab:xrlab_e2e@127.0.0.1:5435/xrlab_e2e';
const DATABASE_FILES = [
  'migrations/0001_init.sql',
  'migrations/0002_pc2_kiosk_qr_indexes.sql',
  'migrations/0003_pc4_admin_manual_audit.sql',
  'migrations/0004_auth_propio.sql',
  'migrations/0005_primer_ingreso.sql',
  'migrations/0006_firebase_legacy_hash.sql',
  'migrations/0007_auth_attempts.sql',
  'migrations/0008_client_device_errors.sql',
  'migrations/0009_notifications_outbox_jobs.sql',
  'migrations/0010_student_schedules.sql',
  'migrations/0011_first_access_existing_accounts.sql',
  'migrations/0012_absence_notifications.sql',
  'migrations/0013_attendance_schedule_check.sql',
  'seeds/0001_seed_dev.sql',
  'seeds/0002_seed_dev_users.sql',
];

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL },
  });

  if (result.status !== 0) {
    throw new Error(`Falló: ${command} ${args.join(' ')}`);
  }
}

run('docker', ['compose', '-f', 'compose.yaml', 'down', '--volumes'], E2E_DIR);
run('docker', ['compose', '-f', 'compose.yaml', 'up', '--detach', '--wait'], E2E_DIR);

for (const file of DATABASE_FILES) {
  run(process.execPath, ['scripts/run-sql.mjs', file], join(REPO_DIR, 'database'));
}

run(process.execPath, ['scripts/seed-dev-passwords.mjs'], join(REPO_DIR, 'apps', 'api'));

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
await db.query('update academic_periods set start_date = current_date - 30, end_date = current_date + 90');
await db.query("insert into kiosks (code, name, location, active) values ('XR-KIOSK-02', 'Kiosko de pruebas', 'Pasillo', true)");
await db.end();
console.log('Base de pruebas lista.');
