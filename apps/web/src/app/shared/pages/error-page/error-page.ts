import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

interface ErrorCopy {
  title: string;
  message: string;
}

const ERROR_COPY: Readonly<Record<string, ErrorCopy>> = {
  ROLE_FORBIDDEN: {
    title: 'Acceso no autorizado',
    message: 'Su rol no tiene permisos para acceder a esta sección.',
  },
  NETWORK: {
    title: 'Sin conexión con el servidor',
    message:
      'No se pudo verificar la sesión con el servidor de XRLAB. Si estuvo inactivo, puede tardar ' +
      'hasta dos minutos en responder. Intente de nuevo en un momento.',
  },
};

const DEFAULT_COPY: ErrorCopy = {
  title: 'Ruta no disponible',
  message: 'La ruta solicitada no existe o todavía no está habilitada para este punto de control.',
};

@Component({
  selector: 'app-error-page',
  imports: [RouterLink],
  template: `
    <section class="card hero-card">
      <p class="eyebrow">Error controlado</p>
      <h1>{{ copy.title }}</h1>
      <p class="lead">{{ copy.message }}</p>

      @if (returnUrl) {
        <div class="warning-box">Ruta solicitada: {{ returnUrl }}</div>
      }

      <div class="actions">
        @if (canRetry) {
          <button class="btn" type="button" (click)="retry()">Reintentar</button>
        }
        <a class="btn" [class.secondary]="canRetry" routerLink="/login">Volver al login</a>
      </div>
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly code = this.route.snapshot.queryParamMap.get('code') ?? 'NOT_FOUND';
  readonly returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  readonly copy = ERROR_COPY[this.code] ?? DEFAULT_COPY;

  /** Solo se reintenta una ruta interna: `navigateByUrl` no sale del origen, pero se evita ofrecer basura. */
  readonly canRetry = this.code === 'NETWORK' && !!this.returnUrl?.startsWith('/');

  retry(): void {
    if (this.canRetry && this.returnUrl) {
      void this.router.navigateByUrl(this.returnUrl);
    }
  }
}
