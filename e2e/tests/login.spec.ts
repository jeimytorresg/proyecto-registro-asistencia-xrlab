import { expect, test } from '@playwright/test';
import { collectPageErrors, signIn } from '../support/actions';
import { forgetLoginAttempts } from '../support/database';
import { ACCOUNTS } from '../support/stack';

const LANDING = [
  { email: ACCOUNTS.admin, path: '/admin/dashboard' },
  { email: ACCOUNTS.teacher, path: '/admin/dashboard' },
  { email: ACCOUNTS.student, path: '/student' },
];

test.beforeEach(forgetLoginAttempts);

for (const { email, path } of LANDING) {
  test(`${email} entra, llega a ${path} y sigue dentro al recargar`, async ({ page }) => {
    const errors = collectPageErrors(page);

    await signIn(page, email);
    await expect(page).toHaveURL(path);
    await page.reload();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    expect(errors).toEqual([]);
  });
}

test('una contraseña equivocada no deja entrar', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Correo institucional').fill(ACCOUNTS.student);
  await page.locator('#login-submit').click();
  await page.locator('#password').fill('no-es-esta-1');
  await page.locator('#login-submit').click();

  await expect(page.getByText('No pudimos continuar')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test('un estudiante no puede abrir el panel', async ({ page }) => {
  await signIn(page, ACCOUNTS.student);
  await page.goto('/admin/students');

  await expect(page).not.toHaveURL(/\/admin/);
  await expect(page.getByRole('heading', { name: 'Estudiantes', exact: true })).toHaveCount(0);
});

test('sin sesión, el panel pide iniciar sesión y al salir vuelve a pedirla', async ({ page }) => {
  await page.goto('/admin/students');
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, ACCOUNTS.admin);
  await page.goto('/admin/dashboard');
  await page.getByRole('button', { name: 'Salir' }).first().click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/admin/dashboard');
  await expect(page).toHaveURL(/\/login/);
});
