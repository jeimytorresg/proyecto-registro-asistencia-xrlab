import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

const INDEX = '<!doctype html><title>XRLAB</title><app-root></app-root>';
const SCRIPT = `console.log("${'x'.repeat(4000)}");`;

async function createApp(webDistDir: string | undefined): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  const config = app.get(ConfigService);
  const original = config.get.bind(config) as (key: string, options?: object) => unknown;

  jest
    .spyOn(config, 'get')
    .mockImplementation((key: unknown, options?: unknown) =>
      key === 'WEB_DIST_DIR' ? webDistDir : original(key as string, options as object),
    );
  configureApp(app);
  await app.init();

  return app;
}

describe('la API sirve la web', () => {
  let dir: string;
  let app: NestExpressApplication;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'xrlab-web-'));
    mkdirSync(join(dir, 'media'));
    writeFileSync(join(dir, 'index.html'), INDEX);
    writeFileSync(join(dir, 'main-7GSSZCUG.js'), SCRIPT);
    writeFileSync(join(dir, 'ngsw.json'), '{}');
    writeFileSync(join(dir, 'ngsw-worker.js'), '1;');
    writeFileSync(join(dir, 'media', 'letra-AB12CD34.woff2'), 'f');
    app = await createApp(dir);
  });

  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(['/', '/kiosk', '/admin/students/123', '/set-password?token=abc.def'])(
    'abre la aplicación en %s sin guardarla en caché',
    async (path) => {
      const response = await request(app.getHttpServer()).get(path).expect(200);

      expect(response.text).toBe(INDEX);
      expect(response.headers['content-type']).toContain('text/html');
      expect(response.headers['cache-control']).toBe('no-cache');
    },
  );

  it.each(['/main-7GSSZCUG.js', '/media/letra-AB12CD34.woff2'])('guarda en caché para siempre %s', async (path) => {
    const response = await request(app.getHttpServer()).get(path).expect(200);

    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it.each(['/ngsw.json', '/ngsw-worker.js', '/index.html'])('nunca deja vieja la actualización: %s', async (path) => {
    const response = await request(app.getHttpServer()).get(path).expect(200);

    expect(response.headers['cache-control']).toBe('no-cache');
  });

  it('la política de seguridad deja leer el QR desde una foto', async () => {
    const response = await request(app.getHttpServer()).get('/').expect(200);

    expect(response.headers['content-security-policy']).toContain("img-src 'self' data: blob:;");
    expect(response.headers['content-security-policy']).toContain("script-src 'self';");
  });

  it('comprime los archivos', async () => {
    const response = await request(app.getHttpServer())
      .get('/main-7GSSZCUG.js')
      .set('Accept-Encoding', 'gzip')
      .expect(200);

    expect(response.headers['content-encoding']).toBe('gzip');
    expect(response.headers['content-type']).toContain('javascript');
  });

  it.each(['/chunk-NOEXISTE.js', '/api', '/api/nope', '/api/nope/otra'])(
    'responde 404 y no la aplicación en %s',
    async (path) => {
      const response = await request(app.getHttpServer()).get(path).expect(404);

      expect(response.body).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    },
  );

  it('no entrega archivos de fuera de la carpeta', async () => {
    const response = await request(app.getHttpServer()).get('/..%2f..%2fpackage.json');

    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it('un POST a una página no devuelve la aplicación', async () => {
    await request(app.getHttpServer()).post('/kiosk').expect(404);
  });

  it('la API sigue respondiendo', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(response.body.ok).toBe(true);
  });

  it('permite la cámara solo a la propia web y no manda el Referer', async () => {
    const response = await request(app.getHttpServer()).get('/registrar').expect(200);

    expect(response.headers['permissions-policy']).toBe('camera=(self), microphone=(), geolocation=()');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('sin WEB_DIST_DIR', () => {
  it('la API no sirve páginas', async () => {
    const app = await createApp(undefined);

    try {
      await request(app.getHttpServer()).get('/kiosk').expect(404);
    } finally {
      await app.close();
    }
  });
});

describe('con una carpeta sin compilar', () => {
  it('no arranca y dice qué falta', async () => {
    await expect(createApp(join(tmpdir(), 'xrlab-no-existe'))).rejects.toThrow(/WEB_DIST_DIR/);
  });
});
