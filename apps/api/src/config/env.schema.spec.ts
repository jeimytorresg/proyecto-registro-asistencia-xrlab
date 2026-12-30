import { validateEnv } from './env.schema';

const BASE_ENV = {
  DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5433/xrlab',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  QR_SIGNING_KEY: 'q'.repeat(32),
};

describe('validateEnv', () => {
  it('aplica valores por defecto con solo las variables obligatorias', () => {
    const env = validateEnv(BASE_ENV);

    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL: BASE_ENV.DATABASE_URL,
      PG_POOL_MAX: 5,
      THROTTLE_TTL_MS: 60_000,
      THROTTLE_LIMIT: 100,
      QR_TOKEN_TTL_SECONDS: 30,
      REFRESH_TTL_DAYS: 30,
    });
    expect(env.CORS_ORIGINS).toEqual(['http://127.0.0.1:4300', 'http://localhost:4300']);
  });

  it('exige un JWT_ACCESS_SECRET de al menos 32 caracteres', () => {
    expect(() => validateEnv({ ...BASE_ENV, JWT_ACCESS_SECRET: 'corto' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('lanza un error que menciona DATABASE_URL cuando falta', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rechaza una DATABASE_URL que no es de Postgres', () => {
    expect(() => validateEnv({ DATABASE_URL: 'mysql://u:p@host/db' })).toThrow(/DATABASE_URL/);
  });

  it('convierte PORT y PG_POOL_MAX de texto a número', () => {
    const env = validateEnv({ ...BASE_ENV, PORT: '8080', PG_POOL_MAX: '10' });

    expect(env.PORT).toBe(8080);
    expect(env.PG_POOL_MAX).toBe(10);
  });

  it('rechaza un PG_POOL_MAX menor que 1', () => {
    expect(() => validateEnv({ ...BASE_ENV, PG_POOL_MAX: '0' })).toThrow(/PG_POOL_MAX/);
  });

  it('separa y recorta CORS_ORIGINS separados por coma', () => {
    const env = validateEnv({
      ...BASE_ENV,
      CORS_ORIGINS: ' https://a.example.com , https://b.example.com ,, ',
    });

    expect(env.CORS_ORIGINS).toEqual(['https://a.example.com', 'https://b.example.com']);
  });

  it('exige CORS_ORIGINS explícito en producción', () => {
    expect(() => validateEnv({ ...BASE_ENV, NODE_ENV: 'production' })).toThrow(/CORS_ORIGINS/);
  });

  it('acepta producción cuando CORS_ORIGINS está definido', () => {
    const env = validateEnv({
      ...BASE_ENV,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://xrlab.example.com',
      RESEND_API_KEY: 're_test_key',
    });

    expect(env.NODE_ENV).toBe('production');
    expect(env.CORS_ORIGINS).toEqual(['https://xrlab.example.com']);
  });

  it('en producción RESEND_API_KEY es opcional: el primer ingreso no usa correo', () => {
    const env = validateEnv({ ...BASE_ENV, NODE_ENV: 'production', CORS_ORIGINS: 'https://xrlab.example.com' });

    expect(env.RESEND_API_KEY).toBeUndefined();
  });

  it('no sirve la web ni cambia los saltos de proxy si no se indica', () => {
    const env = validateEnv(BASE_ENV);

    expect(env.WEB_DIST_DIR).toBeUndefined();
    expect(env.TRUST_PROXY_HOPS).toBe(1);
    expect(validateEnv({ ...BASE_ENV, TRUST_PROXY_HOPS: '3' }).TRUST_PROXY_HOPS).toBe(3);
    expect(() => validateEnv({ ...BASE_ENV, TRUST_PROXY_HOPS: '-1' })).toThrow(/TRUST_PROXY_HOPS/);
  });

  it('el enlace obligatorio para personal está apagado si no se indica', () => {
    expect(validateEnv(BASE_ENV).STAFF_FIRST_ACCESS_BY_EMAIL).toBe(false);
    expect(validateEnv({ ...BASE_ENV, STAFF_FIRST_ACCESS_BY_EMAIL: 'true' }).STAFF_FIRST_ACCESS_BY_EMAIL).toBe(true);
    expect(() => validateEnv({ ...BASE_ENV, STAFF_FIRST_ACCESS_BY_EMAIL: 'si' })).toThrow(/STAFF_FIRST_ACCESS_BY_EMAIL/);
  });

  it('en producción no arranca con el enlace obligatorio si no puede enviar correos', () => {
    const production = {
      ...BASE_ENV,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://xrlab.example.com',
      STAFF_FIRST_ACCESS_BY_EMAIL: 'true',
    };

    const complete = {
      ...production,
      RESEND_API_KEY: 're_test_key',
      MAIL_FROM: 'XRLAB <avisos@xrlab.example.com>',
      APP_BASE_URL: 'https://xrlab.example.com',
    };

    expect(() => validateEnv(production)).toThrow(/necesita RESEND_API_KEY/);
    expect(validateEnv(complete).STAFF_FIRST_ACCESS_BY_EMAIL).toBe(true);
    expect(() => validateEnv({ ...complete, MAIL_FROM: undefined })).toThrow(/MAIL_FROM/);
    expect(() => validateEnv({ ...complete, MAIL_FROM: 'XRLAB <onboarding@resend.dev>' })).toThrow(/MAIL_FROM/);
    expect(() => validateEnv({ ...complete, APP_BASE_URL: undefined })).toThrow(/APP_BASE_URL/);
    expect(() => validateEnv({ ...complete, APP_BASE_URL: 'http://xrlab.example.com' })).toThrow(/APP_BASE_URL/);
  });

  it('valida los parámetros de hash de Firebase con los valores por defecto del proyecto', () => {
    const env = validateEnv(BASE_ENV);

    expect(env.FIREBASE_HASH_SIGNER_KEY).toBeUndefined();
    expect(env.FIREBASE_HASH_SALT_SEPARATOR).toBe('Bw==');
    expect(env.FIREBASE_HASH_ROUNDS).toBe(8);
    expect(env.FIREBASE_HASH_MEM_COST).toBe(14);
    expect(() => validateEnv({ ...BASE_ENV, FIREBASE_HASH_MEM_COST: '20' })).toThrow(/FIREBASE_HASH_MEM_COST/);
  });

  it('deja el job diario apagado sin CRON_SECRET y pone un tope de correos por defecto', () => {
    const env = validateEnv(BASE_ENV);

    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.MAIL_DAILY_LIMIT).toBe(90);
  });

  it('exige un CRON_SECRET de al menos 32 caracteres', () => {
    expect(() => validateEnv({ ...BASE_ENV, CRON_SECRET: 'corto' })).toThrow(/CRON_SECRET/);
    expect(validateEnv({ ...BASE_ENV, CRON_SECRET: 'c'.repeat(32) }).CRON_SECRET).toBe('c'.repeat(32));
  });

  it('valida MAIL_DAILY_LIMIT', () => {
    expect(validateEnv({ ...BASE_ENV, MAIL_DAILY_LIMIT: '250' }).MAIL_DAILY_LIMIT).toBe(250);
    expect(() => validateEnv({ ...BASE_ENV, MAIL_DAILY_LIMIT: '0' })).toThrow(/MAIL_DAILY_LIMIT/);
  });

  it('rechaza un NODE_ENV desconocido', () => {
    expect(() => validateEnv({ ...BASE_ENV, NODE_ENV: 'staging-x' })).toThrow(/NODE_ENV/);
  });
});
