import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ErrorPage } from './error-page';

@Component({ template: 'panel' })
class DashboardStub {}

describe('ErrorPage', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'error', component: ErrorPage },
          { path: 'admin/dashboard', component: DashboardStub },
        ]),
      ],
    });
  });

  async function open(url: string): Promise<{ harness: RouterTestingHarness; root: HTMLElement }> {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, ErrorPage);
    await harness.fixture.whenStable();

    return { harness, root: harness.routeNativeElement as HTMLElement };
  }

  it('sin conexión explica el problema y permite reintentar la ruta pedida', async () => {
    const { harness, root } = await open('/error?code=NETWORK&returnUrl=%2Fadmin%2Fdashboard');

    expect(root.querySelector('h1')?.textContent).toContain('Sin conexión con el servidor');

    root.querySelector<HTMLButtonElement>('button.btn')?.click();
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/admin/dashboard');
  });

  it('no ofrece reintentar hacia una ruta fuera de la aplicación', async () => {
    const { root } = await open('/error?code=NETWORK&returnUrl=https%3A%2F%2Fevil.test');

    expect(root.querySelector('button.btn')).toBeNull();
  });

  it('con un rol sin permisos lo indica y no ofrece reintentar', async () => {
    const { root } = await open('/error?code=ROLE_FORBIDDEN&returnUrl=%2Fadmin%2Fdashboard');

    expect(root.querySelector('h1')?.textContent).toContain('Acceso no autorizado');
    expect(root.querySelector('button.btn')).toBeNull();
  });
});
