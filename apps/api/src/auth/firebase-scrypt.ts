import { createCipheriv, scrypt, timingSafeEqual } from 'node:crypto';

/** Parámetros del proyecto (Firebase console → Authentication → Users → ⋮ → Password hash parameters). */
export interface FirebaseHashConfig {
  signerKey: Buffer;
  saltSeparator: Buffer;
  rounds: number;
  memCost: number;
}

/** Hash y salt de un usuario tal como los entrega `firebase auth:export` (base64). */
export interface FirebaseLegacyHash {
  hash: string;
  salt: string;
}

const DERIVED_KEY_BYTES = 64;
const AES_KEY_BYTES = 32;
const AES_IV = Buffer.alloc(16, 0);
/** N = 2^14 y r = 8 usan unos 16 MB; se deja margen sobre el límite por defecto de Node (32 MB). */
const SCRYPT_MAX_MEMORY = 64 * 1024 * 1024;

function deriveKey(password: string, salt: Buffer, config: FirebaseHashConfig): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      DERIVED_KEY_BYTES,
      { N: 2 ** config.memCost, r: config.rounds, p: 1, maxmem: SCRYPT_MAX_MEMORY },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/**
 * Verifica una contraseña contra un hash exportado de Firebase Auth (scrypt modificado, ver github.com/firebase/scrypt):
 * se deriva una clave con scrypt(contraseña, salt + separador) y con ella se cifra la clave de firma del proyecto
 * en AES-256-CTR; el resultado debe ser igual al hash guardado. Nunca lanza: cualquier dato inválido da `false`.
 */
export async function verifyFirebaseScrypt(
  password: string,
  legacy: FirebaseLegacyHash,
  config: FirebaseHashConfig,
): Promise<boolean> {
  const expected = Buffer.from(legacy.hash, 'base64');

  if (expected.length === 0) {
    return false;
  }

  try {
    const salt = Buffer.concat([Buffer.from(legacy.salt, 'base64'), config.saltSeparator]);
    const derived = await deriveKey(password, salt, config);
    const cipher = createCipheriv('aes-256-ctr', derived.subarray(0, AES_KEY_BYTES), AES_IV);
    const actual = Buffer.concat([cipher.update(config.signerKey), cipher.final()]);

    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
