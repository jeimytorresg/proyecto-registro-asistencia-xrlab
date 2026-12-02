import { Component, computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from './app';
import type { AuthSession, UserRole } from './core/models/auth.models';
import { AuthService } from './core/services/auth.service';

@Component({ template: 'pantalla' })
class ScreenStub {}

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

  async function renderAt(url: string): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl(url);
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
      providers: [
        provideRouter([
          { path: 'login', component: ScreenStub },
          { path: 'student', component: ScreenStub },
          { path: 'kiosk', component: ScreenStub },
        ]),
        {
          provide: AuthService,
          useValue: { session, role: computed(() => session()?.role ?? null), logout },
        },
      ],
    }).compileComponents();
  });

  it('en el login no muestra la cabecera global', async () => {
    const root = await renderAt('/login');

    expect(root.querySelector('.topbar')).toBeNull();
  });

  it('a un estudiante le muestra su nombre y rol, sin volver al panel', async () => {
    session.set(sessionFor('STUDENT'));
    const root = await renderAt('/student');

    expect(root.querySelector('.who strong')?.textContent).toContain('Ada Lovelace');
    expect(root.querySelector('.who span')?.textContent).toContain('Estudiante');
    expect(navLinks(root)).toEqual([]);
  });

  it('a un docente en el kiosko le ofrece volver al panel', async () => {
    session.set(sessionFor('TEACHER'));
    const root = await renderAt('/kiosk');

    expect(navLinks(root)).toEqual(['Volver al panel']);
  });

  it('el botón Salir cierra la sesión', async () => {
    session.set(sessionFor('ADMIN'));
    const root = await renderAt('/kiosk');

    root.querySelector<HTMLButtonElement>('.logout-button')?.click();

    expect(logout).toHaveBeenCalledTimes(1);
  });
});
