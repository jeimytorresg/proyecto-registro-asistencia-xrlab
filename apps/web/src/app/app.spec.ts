import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import type { AuthSession, UserRole } from './core/models/auth.models';
import { AuthService } from './core/services/auth.service';

function sessionFor(role: UserRole): AuthSession {
  return {
    uid: '11111111-1111-4111-8111-111111111111',
    email: 'ada@xrlab.test',
    role,
    profile: {
      id: '11111111-1111-4111-8111-111111111111',
      firebaseUid: 'legacy-uid',
      email: 'ada@xrlab.test',
      role,
      firstName: 'Ada',
      lastName: 'Lovelace',
      active: true,
      lastLoginAt: null,
    },
  };
}

describe('App', () => {
  const session = signal<AuthSession | null>(null);
  const logout = vi.fn().mockResolvedValue(undefined);

  async function render(): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();

    return fixture.nativeElement as HTMLElement;
  }

  function navLinks(root: HTMLElement): string[] {
    return [...root.querySelectorAll('.topbar-nav a')].map((a) => a.textContent?.trim() ?? '');
  }

  beforeEach(async () => {
    session.set(null);
    logout.mockClear();

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), { provide: AuthService, useValue: { session, logout } }],
    }).compileComponents();
  });

  it('muestra la marca de la aplicación', async () => {
    const root = await render();

    expect(root.querySelector('.brand strong')?.textContent).toContain('XRLAB');
  });

  it('sin sesión solo ofrece el enlace de login', async () => {
    const root = await render();

    expect(navLinks(root)).toEqual(['Login']);
    expect(root.querySelector('.logout-button')).toBeNull();
  });

  it('a un estudiante le muestra su área y su nombre', async () => {
    session.set(sessionFor('STUDENT'));
    const root = await render();

    expect(navLinks(root)).toEqual(['Estudiante']);
    expect(root.querySelector('.session-pill')?.textContent).toContain('Ada');
  });

  it('a un admin le muestra el panel y el kiosko', async () => {
    session.set(sessionFor('ADMIN'));
    const root = await render();

    expect(navLinks(root)).toEqual(['Panel', 'Kiosko']);
  });

  it('el botón Salir cierra la sesión', async () => {
    session.set(sessionFor('TEACHER'));
    const root = await render();

    root.querySelector<HTMLButtonElement>('.logout-button')?.click();

    expect(logout).toHaveBeenCalledTimes(1);
  });
});
