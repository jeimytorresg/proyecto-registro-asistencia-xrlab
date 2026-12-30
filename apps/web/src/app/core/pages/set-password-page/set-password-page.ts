import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Alert } from '../../../shared/ui';
import { newPasswordProblem, PASSWORD_MIN_LENGTH } from '../../models/password-policy';
import { AuthService } from '../../services/auth.service';

/** Mismos límites que valida la API para el token de un solo uso (`apps/api/src/auth/auth.schemas.ts`). */
const TOKEN_MIN_LENGTH = 20;
const TOKEN_MAX_LENGTH = 200;

/** Destino de los enlaces que envía la API por correo: `/set-password?token=...`. */
@Component({
  selector: 'app-set-password-page',
  imports: [ReactiveFormsModule, RouterLink, Alert],
  template: `
    <section class="set-password">
      <h1>Crea tu contraseña</h1>

      @if (!hasValidToken) {
        <app-alert kind="err" title="Enlace no válido">
          El enlace no es válido o está incompleto. Ábrelo completo desde tu correo o pide a un
          administrador que restablezca tu acceso.
        </app-alert>
        <a class="btn secondary" routerLink="/login">Ir al inicio de sesión</a>
      } @else if (done(); as doneMessage) {
        <app-alert kind="ok">{{ doneMessage }}</app-alert>
        <a class="btn" routerLink="/login">Iniciar sesión</a>
      } @else {
        <p class="intro">
          Mínimo {{ minLength }} caracteres, con letras y números. El enlace sirve una sola vez y,
          al guardar, se cierran las sesiones abiertas de tu cuenta.
        </p>

        @if (error(); as currentError) {
          <app-alert kind="err" title="No pudimos guardar la contraseña">{{
            currentError
          }}</app-alert>
        }

        <form class="form-grid" [formGroup]="form" (ngSubmit)="submit()" novalidate>
          <div class="field">
            <label for="password">Nueva contraseña</label>
            <input
              id="password"
              type="password"
              formControlName="password"
              autocomplete="new-password"
            />
          </div>

          <div class="field">
            <label for="confirm">Confirmar contraseña</label>
            <input
              id="confirm"
              type="password"
              formControlName="confirm"
              autocomplete="new-password"
            />
          </div>

          <button
            class="btn block"
            type="submit"
            [disabled]="isSubmitting()"
            [attr.aria-busy]="isSubmitting()"
          >
            {{ isSubmitting() ? 'Guardando…' : 'Guardar contraseña' }}
          </button>
        </form>
      }
    </section>
  `,
  styles: `
    .set-password {
      display: grid;
      gap: var(--s-4);
      max-width: 28rem;
      padding: var(--s-8) var(--s-5);
      margin-inline: auto;

      h1 {
        margin: 0;
        font-size: var(--fs-display);
        letter-spacing: -0.02em;
      }

      .intro {
        margin: 0;
        color: var(--ink-2);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SetPasswordPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly token = this.route.snapshot.queryParamMap.get('token') ?? '';

  readonly minLength = PASSWORD_MIN_LENGTH;
  readonly hasValidToken =
    this.token.length >= TOKEN_MIN_LENGTH && this.token.length <= TOKEN_MAX_LENGTH;

  readonly isSubmitting = signal(false);
  readonly error = signal<string | null>(null);
  readonly done = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({ password: [''], confirm: [''] });

  /**
   * El token da acceso a la cuenta: ya leído, se quita de la barra de direcciones para que no quede en el
   * historial ni a la vista. `replaceUrl` evita que el botón Atrás lo devuelva.
   */
  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.has('token')) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { token: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  async submit(): Promise<void> {
    if (this.isSubmitting()) {
      return;
    }

    const validationError = this.validationError();

    if (validationError) {
      this.error.set(validationError);

      return;
    }

    this.isSubmitting.set(true);
    this.error.set(null);

    try {
      this.done.set(await this.auth.setPassword(this.token, this.form.controls.password.value));
      this.form.reset();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No pudimos guardar la contraseña.');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private validationError(): string | null {
    const { password, confirm } = this.form.getRawValue();
    const problem = password ? newPasswordProblem(password) : 'Elige una contraseña.';

    if (problem) {
      return problem;
    }

    return password === confirm ? null : 'Las contraseñas no coinciden.';
  }
}
