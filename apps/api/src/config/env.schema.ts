import { z } from 'zod';

const DEV_CORS_ORIGINS: readonly string[] = ['http://127.0.0.1:4300', 'http://localhost:4300'];

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .string({ error: 'DATABASE_URL es obligatoria' })
      .url('DATABASE_URL debe ser una URL válida')
      .refine((value) => /^postgres(ql)?:\/\//.test(value), 'DATABASE_URL debe ser una URL de Postgres'),
    PG_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    CORS_ORIGINS: z.string().optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
    WEB_DIST_DIR: z.string().min(1).optional(),
    THROTTLE_TTL_MS: z.coerce.number().int().min(1).default(60_000),
    THROTTLE_LIMIT: z.coerce.number().int().min(1).default(100),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET debe tener al menos 32 caracteres'),
    JWT_ACCESS_TTL_S: z.coerce.number().int().min(60).default(900),
    REFRESH_TTL_DAYS: z.coerce.number().int().min(1).default(30),
    AUTH_TOKEN_TTL_HOURS: z.coerce.number().int().min(1).default(48),
    APP_BASE_URL: z.string().url().default('http://localhost:4300'),
    RESEND_API_KEY: z.string().optional(),
    MAIL_FROM: z.string().default('XRLAB <onboarding@resend.dev>'),
    // Tope de correos por día (plan gratis de Resend: ~100). Lo que pase del tope queda en la cola para mañana.
    MAIL_DAILY_LIMIT: z.coerce.number().int().min(1).max(10_000).default(90),
    // Cada cuánto se avisa de las inasistencias: una vez por semana (normal) o cada día (solo para pruebas).
    ABSENCE_NOTICE_FREQUENCY: z.enum(['WEEKLY', 'DAILY']).default('WEEKLY'),
    // Vercel Cron la envía como `Authorization: Bearer`. Sin ella, /api/jobs/daily responde 503.
    CRON_SECRET: z.string().min(32, 'CRON_SECRET debe tener al menos 32 caracteres').optional(),
    STAFF_FIRST_ACCESS_BY_EMAIL: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    QR_SIGNING_KEY: z.string().min(32, 'QR_SIGNING_KEY debe tener al menos 32 caracteres'),
    QR_TOKEN_TTL_SECONDS: z.coerce.number().int().min(1).default(30),
    QR_BATCH_SECONDS: z.coerce.number().int().min(1).default(60),
    QR_ROTATE_SECONDS: z.coerce.number().int().min(1).default(10),
    APP_TIMEZONE: z.string().min(1).default('America/Guayaquil'),
    // Contraseñas importadas de Firebase Auth (Authentication → Users → ⋮ → Password hash parameters).
    // Sin FIREBASE_HASH_SIGNER_KEY las cuentas migradas no pueden entrar hasta que el admin restablezca su acceso.
    FIREBASE_HASH_SIGNER_KEY: z.string().optional(),
    FIREBASE_HASH_SALT_SEPARATOR: z.string().default('Bw=='),
    FIREBASE_HASH_ROUNDS: z.coerce.number().int().min(1).max(64).default(8),
    // Hasta 15: con más, scrypt supera el límite de memoria que se le asigna (64 MB).
    FIREBASE_HASH_MEM_COST: z.coerce.number().int().min(1).max(15).default(14),
  })
  .transform((raw, ctx) => {
    const configuredOrigins = (raw.CORS_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);

    if (raw.NODE_ENV === 'production' && configuredOrigins.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS es obligatorio en producción',
      });
      return z.NEVER;
    }

    if (raw.NODE_ENV === 'production' && raw.STAFF_FIRST_ACCESS_BY_EMAIL && !raw.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['STAFF_FIRST_ACCESS_BY_EMAIL'],
        message: 'STAFF_FIRST_ACCESS_BY_EMAIL necesita RESEND_API_KEY para enviar los enlaces',
      });
      return z.NEVER;
    }

    if (raw.NODE_ENV === 'production' && raw.STAFF_FIRST_ACCESS_BY_EMAIL && /@resend\.dev>?\s*$/i.test(raw.MAIL_FROM)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_FROM'],
        message: 'STAFF_FIRST_ACCESS_BY_EMAIL necesita un MAIL_FROM con un dominio verificado, no @resend.dev',
      });
      return z.NEVER;
    }

    if (raw.NODE_ENV === 'production' && raw.STAFF_FIRST_ACCESS_BY_EMAIL && !raw.APP_BASE_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_BASE_URL'],
        message: 'STAFF_FIRST_ACCESS_BY_EMAIL necesita APP_BASE_URL con la dirección https de la web',
      });
      return z.NEVER;
    }

    return {
      ...raw,
      CORS_ORIGINS: configuredOrigins.length > 0 ? configuredOrigins : [...DEV_CORS_ORIGINS],
    };
  });

export type Env = z.output<typeof envSchema>;

/**
 * Valida y normaliza las variables de entorno. Falla al arrancar con un mensaje legible, sin incluir
 * los valores recibidos (pueden ser secretos).
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');

    throw new Error(`Variables de entorno inválidas:\n${details}`);
  }

  return result.data;
}
