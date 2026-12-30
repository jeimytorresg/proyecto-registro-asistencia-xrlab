import { expect, test } from '@playwright/test';
import { collectPageErrors, signIn } from '../support/actions';
import { forgetLoginAttempts } from '../support/database';
import { ACCOUNTS } from '../support/stack';

const ADMIN_PAGES = [
  ['dashboard', 'Resumen operativo'],
  ['attendance', 'Registros de asistencia'],
  ['students', 'Estudiantes'],
  ['manual-records', /manual/i],
  ['audit', /acciones/i],
  ['teachers', 'Docentes'],
  ['periods', /eriodos/],
  ['kiosks', 'Kioskos autorizados'],
  ['device-errors', /cámara/i],
  ['notifications', 'Avisos'],
] as const;
const ADMIN_ONLY = ['teachers', 'periods', 'kiosks', 'device-errors'];
const NEW_STUDENT_PASSWORD = 'Clave.Nueva.2026';

test.beforeEach(forgetLoginAttempts);

test('el administrador abre todas las páginas del panel sin errores', async ({ page }) => {
  const errors = collectPageErrors(page);
  await signIn(page, ACCOUNTS.admin);

  for (const [path, heading] of ADMIN_PAGES) {
    await page.goto(`/admin/${path}`);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expect(page.locator('.skeleton-rows')).toHaveCount(0);
    await expect(page.locator('app-alert[kind="err"]')).toHaveCount(0);
  }

  expect(errors).toEqual([]);
});

test('un docente no puede abrir las páginas de administración', async ({ page }) => {
  await signIn(page, ACCOUNTS.teacher);

  for (const path of ADMIN_ONLY) {
    await page.goto(`/admin/${path}`);
    await expect(page).not.toHaveURL(new RegExp(`/admin/${path}`));
  }
});

test('registra a un estudiante, que crea su contraseña y entra', async ({ page, browser }) => {
  const suffix = Date.now().toString(36);
  const email = `nueva-${suffix}@xrlab.test`;
  await signIn(page, ACCOUNTS.admin);
  await page.goto('/admin/students');
  await page.locator('#s-code').fill(`EST-${suffix}`);
  await page.locator('#s-email').fill(email);
  await page.locator('#s-first').fill('Nueva');
  await page.locator('#s-last').fill('Persona');
  await page.getByLabel('Docente asignado').selectOption({ label: ACCOUNTS.teacher });
  await page.getByRole('button', { name: 'Guardar estudiante' }).click();
  await expect(page.getByText('Estudiante guardado.')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: email })).toContainText('Sin horario');

  const context = await browser.newContext();
  const student = await context.newPage();
  await student.goto('/login');
  await student.getByLabel('Correo institucional').fill(email);
  await student.locator('#login-submit').click();
  await student.locator('#new-password').fill(NEW_STUDENT_PASSWORD);
  await student.locator('#password-confirmation').fill(NEW_STUDENT_PASSWORD);
  await student.locator('#login-submit').click();
  await expect(student.getByRole('heading', { name: 'Tu horario' })).toBeVisible();
  await context.close();
});

test('un kiosko nuevo aparece en la lista para abrir', async ({ page }) => {
  const suffix = Date.now().toString(36).toUpperCase();
  await signIn(page, ACCOUNTS.admin);
  await page.goto('/admin/kiosks');
  await page.locator('#k-code').fill(`XR-${suffix}`);
  await page.locator('#k-name').fill(`Kiosko ${suffix}`);
  await page.locator('#k-location').fill('Segundo piso');
  await page.getByRole('button', { name: 'Guardar kiosko' }).click();
  await expect(page.getByText('Kiosko guardado.')).toBeVisible();

  await page.goto('/kiosk');
  await expect(page.getByRole('button', { name: `Abrir sesión en Kiosko ${suffix}` })).toBeVisible();
});
