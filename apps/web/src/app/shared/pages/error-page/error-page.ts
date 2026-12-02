import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';

interface ErrorCopy {
  title: string;
  message: string;
}

const ERROR_COPY: Readonly<Record<string, ErrorCopy>> = {
  ROLE_FORBIDDEN: {
    title: 'No tienes acceso a esta sección',
    message:
      'Tu rol no tiene permisos para entrar aquí. Si crees que es un error, avisa a un administrador.',
  },
  NETWORK: {
    title: 'Sin conexión con el servidor',
    message:
      'No pudimos verificar tu sesión con el servidor. Si estuvo inactivo, puede tardar un momento en ' +
      'responder. Inténtalo de nuevo.',
  },
};

const DEFAULT_COPY: ErrorCopy = {
  title: 'No encontramos esta página',
  message: 'La dirección no existe o ya no está disponible. Revisa el enlace o vuelve al inicio.',
};

@Component({
  selector: 'app-error-page',
  imports: [RouterLink],
  template: `
    <section class="error-page">
      <h1>{{ copy.title }}</h1>
      <p>{{ copy.message }}</p>

      <div class="actions">
        @if (canRetry) {
          <button class="btn" type="button" (click)="retry()">Reintentar</button>
        }
        <a class="btn" [class.secondary]="canRetry" [routerLink]="home()">Volver al inicio</a>
      </div>

      @if (returnUrl) {
        <small>Dirección solicitada: {{ returnUrl }}</small>
      }
    </section>
  `,
  styles: `
    .error-page {
      display: grid;
      justify-items: start;
      gap: var(--s-3);
      max-width: 36rem;
      padding: var(--s-8) var(--s-5);
      margin-inline: auto;

      h1 {
        margin: 0;
        font-size: var(--fs-display);
        letter-spacing: -0.02em;
      }

      p {
        margin: 0;
        color: var(--ink-2);
        font-size: 1.125rem;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);

  readonly code = this.route.snapshot.queryParamMap.get('code') ?? 'NOT_FOUND';
  readonly returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  readonly copy = ERROR_COPY[this.code] ?? DEFAULT_COPY;

  /** Cada rol vuelve a su pantalla; sin sesión, al inicio de sesión. */
  readonly home = computed(() => {
    const role = this.auth.role();
    if (role === 'STUDENT') {
      return '/student';
    }
    return role ? '/admin/dashboard' : '/login';
  });

  /** Solo se reintenta una ruta interna: `navigateByUrl` no sale del origen, pero se evita ofrecer basura. */
  readonly canRetry = this.code === 'NETWORK' && !!this.returnUrl?.startsWith('/');

  retry(): void {
    if (this.canRetry && this.returnUrl) {
      void this.router.navigateByUrl(this.returnUrl);
    }
  }
}
