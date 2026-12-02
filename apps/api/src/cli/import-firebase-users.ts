// Fase 5: importa las contraseñas de Firebase Auth a XRLAB para que nadie tenga que cambiarla.
// Uso, desde apps/api y después de `npm run build`:
//   DATABASE_URL=... node dist/cli/import-firebase-users.js users.json           (modo prueba: no escribe)
//   DATABASE_URL=... node dist/cli/import-firebase-users.js users.json --apply   (escribe en una transacción)
// El archivo sale de `firebase auth:export users.json --format=json --project <id>`. Contiene hashes de
// contraseñas: no se sube al repositorio y se borra al terminar. Esta herramienta nunca los imprime.
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import {
  type ImportAction,
  type ImportPlan,
  parseFirebaseExport,
  planFirebaseImport,
  type ProfileSnapshot,
} from './firebase-import.plan';

const USAGE = 'Uso: DATABASE_URL=... node dist/cli/import-firebase-users.js <users.json> [--apply]';
/** Repite la condición del plan: si alguien definió contraseña entre el plan y la escritura, no se pisa. */
const STILL_WITHOUT_PASSWORD = 'password_hash is null and legacy_password_hash is null';

const print = (line = ''): void => {
  process.stdout.write(`${line}\n`);
};

const printList = (title: string, items: string[]): void => {
  print(`${title}: ${items.length}`);
  items.forEach((item) => print(`  - ${item}`));
};

async function loadProfiles(client: Client): Promise<ProfileSnapshot[]> {
  const result = await client.query<{
    id: string;
    firebase_uid: string;
    email: string;
    has_password: boolean;
    first_access_enabled: boolean;
  }>(
    `select id, firebase_uid, email::text as email, first_access_enabled,
            (password_hash is not null or legacy_password_hash is not null) as has_password
     from users_profiles`,
  );

  return result.rows.map((row) => ({
    id: row.id,
    firebaseUid: row.firebase_uid,
    email: row.email,
    hasPassword: row.has_password,
    firstAccessEnabled: row.first_access_enabled,
  }));
}

async function applyAction(client: Client, action: ImportAction): Promise<number> {
  const result =
    action.kind === 'IMPORT_HASH'
      ? await client.query(
          `update users_profiles set legacy_password_hash = $2, legacy_password_salt = $3, updated_at = now()
           where id = $1 and ${STILL_WITHOUT_PASSWORD} and not first_access_enabled`,
          [action.profileId, action.hash, action.salt],
        )
      : await client.query(
          `update users_profiles set first_access_enabled = true, updated_at = now()
           where id = $1 and ${STILL_WITHOUT_PASSWORD}`,
          [action.profileId],
        );

  return result.rowCount ?? 0;
}

function printPlan(plan: ImportPlan): void {
  const imports = plan.actions.filter((action) => action.kind === 'IMPORT_HASH');
  const firstAccess = plan.actions.filter((action) => action.kind === 'ENABLE_FIRST_ACCESS');

  print(`Contraseñas de Firebase a importar: ${imports.length}`);
  printList('Sin contraseña en Firebase (quedan con primer ingreso)', firstAccess.map((action) => action.email));
  printList('Omitidas', plan.skipped.map((item) => `${item.email}: ${item.reason}`));
  printList('Encontradas por correo verificado (el UID no coincidía; revisar)', plan.matchedByEmail);
  printList('En Firebase pero sin perfil en XRLAB (no se importan)', plan.withoutProfile);
  printList('Perfiles de XRLAB que no están en el export (necesitarán "Restablecer acceso")', plan.profilesNotExported);
}

async function applyPlan(client: Client, plan: ImportPlan): Promise<number> {
  await client.query('BEGIN');

  try {
    let written = 0;

    for (const action of plan.actions) {
      written += await applyAction(client, action);
    }

    await client.query('COMMIT');

    return written;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function main(): Promise<void> {
  const [file, ...flags] = process.argv.slice(2);
  const databaseUrl = process.env.DATABASE_URL;

  if (!file || !databaseUrl) {
    throw new Error(USAGE);
  }

  const users = parseFirebaseExport(JSON.parse(await readFile(file, 'utf8')));
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const plan = planFirebaseImport(users, await loadProfiles(client));
    printPlan(plan);

    if (!flags.includes('--apply')) {
      print('\nModo prueba: no se escribió nada. Repita con --apply para aplicar.');
      return;
    }

    print(`\nListo: ${await applyPlan(client, plan)} cuentas actualizadas.`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
