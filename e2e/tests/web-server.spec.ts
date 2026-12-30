import { expect, test } from '@playwright/test';
import { collectPageErrors } from '../support/actions';

const UNSTYLED_BUTTON_COLORS = ['rgba(0, 0, 0, 0)', 'rgb(239, 239, 239)', 'rgb(240, 240, 240)'];

test('entrega la web con estilos y sin bloqueos de seguridad', async ({ page }) => {
  const errors = collectPageErrors(page);

  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
  const color = await page.locator('#login-submit').evaluate((button) => getComputedStyle(button).backgroundColor);

  expect(UNSTYLED_BUTTON_COLORS).not.toContain(color);
  expect(errors).toEqual([]);
});

test('las rutas de la API nunca devuelven la web', async ({ request }) => {
  const missing = await request.get('/api/no-existe');
  expect(missing.status()).toBe(404);
  expect(missing.headers()['content-type']).toContain('application/json');

  const deepRoute = await request.get('/admin/students');
  expect(deepRoute.headers()['cache-control']).toBe('no-cache');
  expect(deepRoute.headers()['content-type']).toContain('text/html');
});
