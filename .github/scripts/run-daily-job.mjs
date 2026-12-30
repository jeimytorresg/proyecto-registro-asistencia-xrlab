import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const DEFAULT_WAITS_SECONDS = [0, 120, 180, 1020];
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 150;
const MS_PER_SECOND = 1000;
const OUTCOME = { done: 'done', retry: 'retry', rejected: 'rejected' };

async function attempt(url, secret, timeoutSeconds) {
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(timeoutSeconds * MS_PER_SECOND),
    });
    const body = await response.json().catch(() => null);
    const detail = body?.data?.status ?? body?.error?.code ?? 'sin detalle';
    console.log(`HTTP ${response.status}: ${detail}`);

    if (response.status === 401) {
      return OUTCOME.rejected;
    }

    return response.status === 200 && detail === 'SUCCEEDED' ? OUTCOME.done : OUTCOME.retry;
  } catch (error) {
    console.log(`Sin respuesta: ${error instanceof Error ? error.name : 'error desconocido'}`);

    return OUTCOME.retry;
  }
}

async function main() {
  const { XRLAB_BASE_URL: baseUrl, CRON_SECRET: secret, WAITS_SECONDS: waits, REQUEST_TIMEOUT_SECONDS: timeout } = process.env;

  if (!baseUrl || !secret) {
    console.error('Faltan XRLAB_BASE_URL o CRON_SECRET.');
    return 1;
  }

  const url = new URL('/api/jobs/daily', baseUrl);
  const waitsSeconds = waits ? waits.split(',').map(Number) : DEFAULT_WAITS_SECONDS;
  const timeoutSeconds = timeout ? Number(timeout) : DEFAULT_REQUEST_TIMEOUT_SECONDS;

  for (const [index, waitSeconds] of waitsSeconds.entries()) {
    await sleep(waitSeconds * MS_PER_SECOND);
    console.log(`Intento ${index + 1} de ${waitsSeconds.length}`);
    const outcome = await attempt(url, secret, timeoutSeconds);

    if (outcome === OUTCOME.done) {
      return 0;
    }

    if (outcome === OUTCOME.rejected) {
      console.error('La API rechazó el secreto: CRON_SECRET no coincide con el del servidor.');
      return 1;
    }
  }

  console.error('La tarea diaria no terminó bien en ningún intento.');
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
