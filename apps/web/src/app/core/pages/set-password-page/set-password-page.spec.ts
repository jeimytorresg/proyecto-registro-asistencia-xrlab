import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '../../services/auth.service';
import { SetPasswordPage } from './set-password-page';

const TOKEN = 'tok_'.padEnd(43, 'x');
const PASSWORD = 'Una.Clave.Larga1';

describe('SetPasswordPage', () => {
  const setPassword = vi.fn<(token: string, password: string) => Promise<string>>();

  beforeEach(() => {
    setPassword.mockReset().mockResolvedValue('Contraseña actualizada.');

    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'set-password', component: SetPasswordPage }]),
        { provide: AuthService, useValue: { setPassword } },
      ],
    });
  });

  async function open(url: string): Promise<{ page: SetPasswordPage; root: HTMLElement }> {
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl(url, SetPasswordPage);
    await harness.fixture.whenStable();

    return { page, root: harness.routeNativeElement as HTMLElement };
  }

  it('quita el token de la barra de direcciones y lo usa al guardar', async () => {
    const { page } = await open(`/set-password?token=${TOKEN}`);

    expect(TestBed.inject(Router).url).toBe('/set-password');

    page.form.setValue({ password: PASSWORD, confirm: PASSWORD });
    await page.submit();

    expect(setPassword).toHaveBeenCalledWith(TOKEN, PASSWORD);
    expect(page.done()).toBe('Contraseña actualizada.');
  });

  it('sin token avisa que el enlace no es válido y no muestra el formulario', async () => {
    const { root } = await open('/set-password');

    expect(root.querySelector('[role="alert"]')?.textContent).toContain('El enlace no es válido');
    expect(root.querySelector('form')).toBeNull();
  });

  it('no envía nada si las contraseñas no coinciden', async () => {
    const { page } = await open(`/set-password?token=${TOKEN}`);

    page.form.setValue({ password: PASSWORD, confirm: `${PASSWORD}x` });
    await page.submit();

    expect(setPassword).not.toHaveBeenCalled();
    expect(page.error()).toBe('Las contraseñas no coinciden.');
  });
});
