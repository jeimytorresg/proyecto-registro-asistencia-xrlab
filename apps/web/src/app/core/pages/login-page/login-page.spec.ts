import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { AuthService } from '../../services/auth.service';
import { LoginPage } from './login-page';

const EMAIL = 'ana@xrlab.test';

describe('LoginPage', () => {
  const getAccessStatus = vi.fn();
  const completeFirstAccess = vi.fn();
  const requestPasswordLink = vi.fn();
  const login = vi.fn();
  const navigateByUrl = vi.fn();

  beforeEach(() => {
    [getAccessStatus, completeFirstAccess, requestPasswordLink, login, navigateByUrl].forEach((mock) => mock.mockReset());
    getAccessStatus.mockResolvedValue('PASSWORD');
    completeFirstAccess.mockResolvedValue(undefined);
    requestPasswordLink.mockResolvedValue(undefined);
    login.mockResolvedValue({ role: 'STUDENT' });
    navigateByUrl.mockResolvedValue(true);
  });

  function open(query: Record<string, string> = {}): ComponentFixture<LoginPage> {
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        { provide: AuthService, useValue: { getAccessStatus, completeFirstAccess, requestPasswordLink, login } },
        { provide: Router, useValue: { navigateByUrl } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    return fixture;
  }

  async function submit(fixture: ComponentFixture<LoginPage>, values: Record<string, string> = {}): Promise<void> {
    fixture.componentInstance.form.patchValue(values);
    await fixture.componentInstance.submit();
    fixture.detectChanges();
  }

  const text = (fixture: ComponentFixture<LoginPage>): string =>
    (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('pide el correo y no consulta nada si no es válido', async () => {
    const fixture = open();

    await submit(fixture, { email: 'sin-formato' });

    expect(getAccessStatus).not.toHaveBeenCalled();
    expect(text(fixture)).toContain('Revisa el formato del correo');
  });

  it('con contraseña ingresa y va a la pantalla del rol', async () => {
    const fixture = open();
    await submit(fixture, { email: EMAIL });

    await submit(fixture, { password: 'Clave.2026' });

    expect(login).toHaveBeenCalledWith(EMAIL, 'Clave.2026');
    expect(navigateByUrl).toHaveBeenCalledWith('/student');
  });

  it.each([
    ['STUDENT', '/student?x=1', '/student?x=1'],
    ['STUDENT', '/admin/dashboard', '/student'],
    ['STUDENT', 'https://evil.example', '/student'],
    ['ADMIN', '/kiosk', '/kiosk'],
    ['TEACHER', '/admin/teachers', '/admin/dashboard'],
    ['TEACHER', '/admin/attendance', '/admin/attendance'],
  ])('%s con returnUrl %s va a %s', async (role, returnUrl, expected) => {
    login.mockResolvedValue({ role });
    const fixture = open({ returnUrl });
    await submit(fixture, { email: EMAIL });

    await submit(fixture, { password: 'Clave.2026' });

    expect(navigateByUrl).toHaveBeenCalledWith(expected);
  });

  it('un estudiante en su primer ingreso crea la contraseña y entra', async () => {
    getAccessStatus.mockResolvedValue('FIRST_ACCESS');
    const fixture = open();
    await submit(fixture, { email: EMAIL });
    expect(text(fixture)).toContain('Crea tu contraseña');

    await submit(fixture, { password: 'Clave.2026', passwordConfirmation: 'Clave.2026' });

    expect(completeFirstAccess).toHaveBeenCalledWith(EMAIL, 'Clave.2026', 'Clave.2026');
    expect(login).toHaveBeenCalled();
  });

  it.each([
    [{ password: '', passwordConfirmation: '' }, 'Elige una contraseña.'],
    [{ password: 'Clave.2026', passwordConfirmation: '' }, 'Repite la contraseña.'],
    [{ password: 'Clave.2026', passwordConfirmation: 'otra' }, 'Las contraseñas no coinciden.'],
  ])('no crea la contraseña con %o', async (values, message) => {
    getAccessStatus.mockResolvedValue('FIRST_ACCESS');
    const fixture = open();
    await submit(fixture, { email: EMAIL });

    await submit(fixture, values);

    expect(completeFirstAccess).not.toHaveBeenCalled();
    expect(text(fixture)).toContain(message);
  });

  it('a un docente o admin pendiente le envía el enlace en lugar de pedirle una contraseña', async () => {
    getAccessStatus.mockResolvedValue('EMAIL_LINK');
    const fixture = open();
    await submit(fixture, { email: EMAIL });
    expect((fixture.nativeElement as HTMLElement).querySelector('input[type="password"]')).toBeNull();
    expect(requestPasswordLink).not.toHaveBeenCalled();

    await submit(fixture);

    expect(requestPasswordLink).toHaveBeenCalledWith(EMAIL);
    expect(login).not.toHaveBeenCalled();
    expect(text(fixture)).toContain('Revisa tu correo');
    expect(text(fixture)).not.toContain('Enviarme el enlace');
  });

  it('si no se pudo pedir el enlace muestra el error y deja reintentar', async () => {
    getAccessStatus.mockResolvedValue('EMAIL_LINK');
    requestPasswordLink.mockRejectedValue(new Error('Sin conexión'));
    const fixture = open();
    await submit(fixture, { email: EMAIL });

    await submit(fixture);

    expect(text(fixture)).toContain('Sin conexión');
    expect(text(fixture)).toContain('Enviarme el enlace');
  });

  it('usar otro correo vuelve al inicio y borra lo escrito', async () => {
    const fixture = open();
    await submit(fixture, { email: EMAIL });
    fixture.componentInstance.form.patchValue({ password: 'Clave.2026' });

    fixture.componentInstance.changeEmail();

    expect(fixture.componentInstance.step()).toBe('email');
    expect(fixture.componentInstance.form.getRawValue().password).toBe('');
  });

  it('muestra el error del servidor cuando la contraseña no es correcta', async () => {
    login.mockRejectedValue(new Error('Correo o contraseña incorrectos.'));
    const fixture = open();
    await submit(fixture, { email: EMAIL });

    await submit(fixture, { password: 'mala' });

    expect(text(fixture)).toContain('Correo o contraseña incorrectos.');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
});
