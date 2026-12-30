import { type APIRequestContext, expect, type Page } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { PASSWORD } from './stack';

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Correo institucional').fill(email);
  await page.locator('#login-submit').click();
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#login-submit').click();
  await expect(page).not.toHaveURL(/\/login/);
}

export async function apiToken(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.post('/api/auth/login', { data: { email, password: PASSWORD } });
  expect(response.status()).toBe(200);

  return (await response.json()).data.accessToken;
}

export async function readKioskQr(page: Page): Promise<string> {
  const image = page.getByAltText('Código QR temporal para registrar la asistencia');
  await expect(image).toBeVisible();
  const source = (await image.getAttribute('src')) ?? '';
  const png = PNG.sync.read(Buffer.from(source.split(',')[1] ?? '', 'base64'));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);

  if (!decoded) {
    throw new Error('No se pudo leer el QR del kiosko');
  }

  return decoded.data;
}

export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/status of 401/.test(message.text())) {
      errors.push(message.text());
    }
  });

  return errors;
}
