import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { collectPageErrors, readKioskQr, signIn } from '../support/actions';
import { clearAttendance, declareSchedule, EVERY_DAY, runSql } from '../support/database';
import { ACCOUNTS } from '../support/stack';

const DAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const DAYS_AWAY = 3;
const REASON = 'Vine a terminar la práctica pendiente del lunes';

let kioskContext: BrowserContext;
let kiosk: Page;

function weekdayFarFromToday(): number {
  const mondayFirst = (new Date().getDay() + 6) % DAY_NAMES.length;

  return ((mondayFirst + DAYS_AWAY) % DAY_NAMES.length) + 1;
}

async function scanFromPhone(student: Page): Promise<void> {
  await student.goto('about:blank');
  await student.goto(await readKioskQr(kiosk));
}

test.beforeAll(async ({ browser }) => {
  kioskContext = await browser.newContext();
  kiosk = await kioskContext.newPage();
  await signIn(kiosk, ACCOUNTS.teacher);
  await kiosk.goto('/kiosk');
  await kiosk.getByRole('button', { name: 'Abrir sesión en Kiosko principal XRLAB' }).click();
  await readKioskQr(kiosk);
});

test.afterAll(async () => {
  await kioskContext.close();
});

test.beforeEach(clearAttendance);

test('declara su horario, entra fuera de hora, explica el motivo, sale y el docente lo ve', async ({ page, browser }) => {
  const errors = collectPageErrors(page);

  await signIn(page, ACCOUNTS.student);
  await expect(page.getByRole('heading', { name: 'Tu horario' })).toBeVisible();
  const day = DAY_NAMES[weekdayFarFromToday() - 1];
  await page.getByRole('button', { name: `${day} de 09:00 a 10:00` }).click();
  await page.getByRole('button', { name: `${day} de 10:00 a 11:00` }).click();
  await expect(page.getByText('Total semanal: 2 h')).toBeVisible();
  await page.getByRole('button', { name: 'Guardar horario' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Guardar horario' }).click();
  await expect(page.getByText('Horario guardado.')).toBeVisible();

  await scanFromPhone(page);
  await page.getByLabel('¿Por qué viniste fuera de tu horario?').fill('corto');
  await page.getByRole('button', { name: 'Enviar motivo' }).click();
  await expect(page.getByText('Escribe al menos 10 caracteres.')).toBeVisible();
  await page.getByLabel('¿Por qué viniste fuera de tu horario?').fill(REASON);
  await page.getByRole('button', { name: 'Enviar motivo' }).click();
  await expect(page.getByRole('heading', { name: 'Motivo enviado' })).toBeVisible();

  await scanFromPhone(page);
  await page.getByRole('button', { name: 'Confirmar salida' }).click();
  await expect(page.getByText('Escribe al menos una actividad para registrar tu salida.')).toBeVisible();
  await page.getByLabel('Actividades realizadas').fill('Prueba del visor\nInforme de resultados');
  await page.getByRole('button', { name: 'Confirmar salida' }).click();
  await expect(page.getByRole('heading', { name: 'Salida registrada' })).toBeVisible();
  await expect(page.getByText('Informe de resultados')).toBeVisible();
  expect(errors).toEqual([]);

  const teacherContext = await browser.newContext();
  const teacher = await teacherContext.newPage();
  await signIn(teacher, ACCOUNTS.teacher);
  await teacher.goto('/admin/attendance');
  const row = teacher.getByRole('row').filter({ hasText: 'Estudiante XRLAB' });
  await expect(row).toContainText('Fuera de horario');
  await expect(row).toContainText(REASON);
  await expect(row).toContainText('Prueba del visor; Informe de resultados');
  await teacherContext.close();
});

test('en su horario entra sin que le pidan un motivo', async ({ page }) => {
  await declareSchedule(EVERY_DAY);
  await signIn(page, ACCOUNTS.student);
  await expect(page.getByRole('heading', { name: 'Tu horario' })).toHaveCount(0);

  await scanFromPhone(page);

  await expect(page.getByRole('heading', { name: 'Entrada registrada' })).toBeVisible();
  await expect(page.getByLabel('¿Por qué viniste fuera de tu horario?')).toHaveCount(0);
  const [session] = await runSql<{ within: boolean }>('select entry_within_schedule as within from attendance_sessions');
  expect(session?.within).toBe(true);
});

test('si pospone el motivo, se lo piden al salir', async ({ page }) => {
  await declareSchedule([weekdayFarFromToday()]);
  await signIn(page, ACCOUNTS.student);

  await scanFromPhone(page);
  await page.getByRole('button', { name: 'Escribirlo después' }).click();
  await scanFromPhone(page);
  await page.getByLabel('Actividades realizadas').fill('Práctica');
  await page.getByRole('button', { name: 'Confirmar salida' }).click();
  await expect(page.getByText('Escribe al menos 10 caracteres.')).toBeVisible();
  await page.getByLabel('¿Por qué entraste fuera de tu horario?').fill(REASON);
  await page.getByRole('button', { name: 'Confirmar salida' }).click();

  await expect(page.getByRole('heading', { name: 'Salida registrada' })).toBeVisible();
});

test('sin iniciar sesión, el QR lleva al login y después registra la entrada', async ({ page }) => {
  await declareSchedule(EVERY_DAY);
  await page.goto(await readKioskQr(kiosk));
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, ACCOUNTS.student);

  await expect(page.getByRole('heading', { name: 'Entrada registrada' })).toBeVisible();
});

test('si la cámara no sirve, una foto del QR registra la entrada', async ({ page }) => {
  await declareSchedule(EVERY_DAY);
  await signIn(page, ACCOUNTS.student);
  await readKioskQr(kiosk);
  const photo = await kiosk.getByAltText('Código QR temporal para registrar la asistencia').screenshot();

  await page.locator('input[type="file"]').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer: photo });

  await expect(page.getByRole('heading', { name: 'Entrada registrada' })).toBeVisible();
});
