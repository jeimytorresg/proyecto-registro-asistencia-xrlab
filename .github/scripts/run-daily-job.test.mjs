import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const SCRIPT = fileURLToPath(new URL('./run-daily-job.mjs', import.meta.url));
const SECRET = 'secreto-de-prueba-secreto-de-prueba-0123';
const SUCCEEDED = [200, { ok: true, data: { status: 'SUCCEEDED' } }];
const FAILED = [200, { ok: true, data: { status: 'FAILED' } }];
const RUNNING = [409, { ok: false, error: { code: 'JOB_ALREADY_RUNNING' } }];
const WAKING_UP = [502, '<html>waking up</html>'];

async function runAgainst(responses, env = {}) {
  const received = [];
  const server = createServer((request, response) => {
    const next = responses[Math.min(received.length, responses.length - 1)];
    received.push({ url: request.url, authorization: request.headers.authorization });

    if (next === 'hang') {
      return;
    }

    const [status, body] = next;
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const child = spawn(process.execPath, [SCRIPT], {
    env: {
      ...process.env,
      XRLAB_BASE_URL: `http://127.0.0.1:${server.address().port}/`,
      CRON_SECRET: SECRET,
      WAITS_SECONDS: '0,0,0,0',
      REQUEST_TIMEOUT_SECONDS: '1',
      ...env,
    },
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exitCode = await new Promise((resolve) => child.on('close', resolve));
  server.closeAllConnections();
  server.close();

  return { exitCode, received, output };
}

test('una respuesta SUCCEEDED termina bien al primer intento', async () => {
  const { exitCode, received } = await runAgainst([SUCCEEDED]);

  assert.equal(exitCode, 0);
  assert.deepEqual(received, [{ url: '/api/jobs/daily', authorization: `Bearer ${SECRET}` }]);
});

test('reintenta mientras el servidor despierta, falla un paso o hay otra corrida en curso', async () => {
  const { exitCode, received } = await runAgainst([WAKING_UP, FAILED, RUNNING, SUCCEEDED]);

  assert.equal(exitCode, 0);
  assert.equal(received.length, 4);
});

test('una petición que nunca responde cuenta como intento fallido', async () => {
  const { exitCode, received } = await runAgainst(['hang', SUCCEEDED]);

  assert.equal(exitCode, 0);
  assert.equal(received.length, 2);
});

test('que otra corrida siga en curso no cuenta como éxito', async () => {
  const { exitCode, received } = await runAgainst([RUNNING]);

  assert.equal(exitCode, 1);
  assert.equal(received.length, 4);
});

test('con el secreto equivocado no insiste', async () => {
  const { exitCode, received, output } = await runAgainst([[401, { ok: false, error: { code: 'CRON_UNAUTHORIZED' } }]]);

  assert.equal(exitCode, 1);
  assert.equal(received.length, 1);
  assert.match(output, /CRON_SECRET/);
});

test('nunca escribe el secreto y avisa si falta configurarlo', async () => {
  const failed = await runAgainst([FAILED]);
  const missing = await runAgainst([SUCCEEDED], { CRON_SECRET: '' });

  assert.ok(!failed.output.includes(SECRET));
  assert.equal(missing.exitCode, 1);
  assert.equal(missing.received.length, 0);
});

test('por defecto el último intento cae después de que vence el candado de 15 minutos', async () => {
  const { DEFAULT_WAITS_SECONDS } = await import('./run-daily-job.mjs');

  assert.ok(DEFAULT_WAITS_SECONDS.at(-1) > 15 * 60);
});
