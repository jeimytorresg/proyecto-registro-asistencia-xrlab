import { expect, type Page, test } from '@playwright/test';
import { apiToken, readKioskQr, signIn } from '../support/actions';
import { runSql } from '../support/database';
import { ACCOUNTS } from '../support/stack';

const BATCH_URL = '**/api/kiosk/qr/batch';
const WATCH_MS = 12_000;
const MAX_REQUESTS_WHILE_FAILING = 5;

async function openKiosk(page: Page): Promise<void> {
  await signIn(page, ACCOUNTS.teacher);
  await page.goto('/kiosk?codigo=XR-KIOSK-02');
  await page.getByRole('button', { name: 'Abrir sesión' }).click();
  await readKioskQr(page);
}

test('con la API caída no repite el pedido sin parar y se recupera', async ({ page }) => {
  await openKiosk(page);
  let requests = 0;
  await page.route(BATCH_URL, (route) => {
    requests += 1;

    return route.fulfill({ status: 503, json: { ok: false, error: { code: 'DOWN', message: 'Sin servicio' } } });
  });

  await page.getByRole('button', { name: 'Renovar QR' }).click();
  await page.waitForTimeout(WATCH_MS);
  expect(requests).toBeGreaterThan(0);
  expect(requests).toBeLessThanOrEqual(MAX_REQUESTS_WHILE_FAILING);

  await page.unroute(BATCH_URL);
  await page.getByRole('button', { name: 'Renovar QR' }).click();
  await expect(page.getByText('Problema con el kiosko')).toHaveCount(0);
  await readKioskQr(page);
});

test('si cierran la sesión desde otro lado, el kiosko deja de pedir QR', async ({ page, request }) => {
  await openKiosk(page);
  const [session] = await runSql<{ id: string }>(
    `select ks.id from kiosk_sessions ks join kiosks k on k.id = ks.kiosk_id
     where k.code = 'XR-KIOSK-02' order by ks.created_at desc limit 1`,
  );
  const token = await apiToken(request, ACCOUNTS.teacher);
  const closed = await request.post('/api/kiosk/sessions/close', {
    headers: { Authorization: `Bearer ${token}` },
    data: { kioskSessionId: session?.id },
  });
  expect(closed.ok()).toBe(true);

  await page.getByRole('button', { name: 'Renovar QR' }).click();
  await expect(page.getByRole('heading', { name: 'Kiosko de asistencia' })).toBeVisible();
  let requests = 0;
  page.on('request', (sent) => {
    requests += sent.url().includes('/kiosk/qr/batch') ? 1 : 0;
  });
  await page.waitForTimeout(3_000);
  expect(requests).toBe(0);
});
