import { z } from 'zod';

/** Usuario tal como lo entrega `firebase auth:export <archivo> --format=json` (solo los campos que se usan). */
export interface FirebaseExportUser {
  localId: string;
  email?: string;
  emailVerified?: boolean;
  passwordHash?: string;
  salt?: string;
  disabled?: boolean;
}

/** Estado actual de un perfil de XRLAB, leído antes de planificar. */
export interface ProfileSnapshot {
  id: string;
  firebaseUid: string;
  email: string;
  /** Ya tiene contraseña en XRLAB (argon2id o un hash importado antes). */
  hasPassword: boolean;
  /** El admin habilitó el primer ingreso (alta o "Restablecer acceso"): no se le vuelve a poner el hash viejo. */
  firstAccessEnabled: boolean;
}

export type ImportAction =
  | { kind: 'IMPORT_HASH'; profileId: string; email: string; hash: string; salt: string }
  | { kind: 'ENABLE_FIRST_ACCESS'; profileId: string; email: string };

export interface ImportPlan {
  actions: ImportAction[];
  skipped: Array<{ email: string; reason: string }>;
  /** Cruces por correo (el UID no coincidía): revisarlos antes de aplicar. */
  matchedByEmail: string[];
  /** Usuarios de Firebase sin perfil en XRLAB: no se importan. */
  withoutProfile: string[];
  /** Perfiles de XRLAB que no aparecen en el export: necesitarán "restablecer acceso" desde el panel. */
  profilesNotExported: string[];
}

const exportSchema = z.object({
  users: z.array(
    z.object({
      localId: z.string().min(1),
      email: z.string().optional(),
      emailVerified: z.boolean().optional(),
      passwordHash: z.string().optional(),
      salt: z.string().optional(),
      disabled: z.boolean().optional(),
    }),
  ),
});

export function parseFirebaseExport(json: unknown): FirebaseExportUser[] {
  const parsed = exportSchema.safeParse(json);

  if (!parsed.success) {
    throw new Error('El archivo no tiene el formato de `firebase auth:export --format=json`.');
  }

  return parsed.data.users;
}

type Decision = ImportAction | { skip: string };

function decide(user: FirebaseExportUser, profile: ProfileSnapshot): Decision {
  if (user.disabled) {
    return { skip: 'deshabilitada en Firebase' };
  }

  if (profile.hasPassword) {
    return { skip: 'ya tiene contraseña en XRLAB' };
  }

  if (profile.firstAccessEnabled) {
    return { skip: 'primer ingreso ya habilitado desde el panel' };
  }

  if (user.passwordHash && user.salt) {
    return { kind: 'IMPORT_HASH', profileId: profile.id, email: profile.email, hash: user.passwordHash, salt: user.salt };
  }

  // Nunca definió contraseña en Firebase: estaba pendiente de primer ingreso y lo sigue estando.
  return { kind: 'ENABLE_FIRST_ACCESS', profileId: profile.id, email: profile.email };
}

/**
 * Cruza el export de Firebase con los perfiles de XRLAB: por UID (lo normal) y, si no coincide, por correo solo si
 * Firebase lo marcó como verificado (con la API pública cualquiera pudo registrar una cuenta con el correo de otro).
 * No toca cuentas que ya tienen contraseña en XRLAB, así que se puede ejecutar más de una vez.
 */
export function planFirebaseImport(users: FirebaseExportUser[], profiles: ProfileSnapshot[]): ImportPlan {
  const byUid = new Map(profiles.map((profile) => [profile.firebaseUid, profile]));
  const byEmail = new Map(profiles.map((profile) => [profile.email.toLowerCase(), profile]));
  const matched = new Set<string>();
  const plan: ImportPlan = { actions: [], skipped: [], matchedByEmail: [], withoutProfile: [], profilesNotExported: [] };

  for (const user of users) {
    const byVerifiedEmail = user.email && user.emailVerified ? byEmail.get(user.email.toLowerCase()) : undefined;
    const profile = byUid.get(user.localId) ?? byVerifiedEmail;

    if (!profile) {
      plan.withoutProfile.push(user.email ?? user.localId);
      continue;
    }

    matched.add(profile.id);

    if (!byUid.has(user.localId)) {
      plan.matchedByEmail.push(profile.email);
    }

    const decision = decide(user, profile);

    if ('skip' in decision) {
      plan.skipped.push({ email: profile.email, reason: decision.skip });
    } else {
      plan.actions.push(decision);
    }
  }

  plan.profilesNotExported = profiles.filter((profile) => !matched.has(profile.id)).map((profile) => profile.email);

  return plan;
}
