import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import {
  type AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';

/** Mismos límites que valida la API (`apps/api/src/auth/auth.schemas.ts`). */
const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;
const TOKEN_MIN_LENGTH = 20;
const TOKEN_MAX_LENGTH = 200;

function passwordsMatch(group: AbstractControl): ValidationErrors | null {
  const password = group.get('password')?.value;
  const confirm = group.get('confirm')?.value;

  return password && confirm && password !== confirm ? { mismatch: true } : null;
}

/** Destino de los enlaces de invitación y de restablecimiento que envía la API: `/set-password?token=...`. */
@Component({
  selector: 'app-set-password-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="placeholder-layout">
      <article class="card hero-card">
        <p class="eyebrow">Cuenta XRLAB</p>
        <h1>Defina su contraseña</h1>

        @if (!hasValidToken) {
          <div class="error-box" role="alert">
            El enlace no es válido. Pida uno nuevo desde «¿Olvidó su contraseña?».
          </div>
          <p class="lead"><a routerLink="/forgot-password">Solicitar un enlace nuevo</a></p>
        } @else if (done(); as doneMessage) {
          <div class="success-box" role="status">{{ doneMessage }}</div>
          <div class="actions">
            <a class="btn" routerLink="/login">Ir al inicio de sesión</a>
          </div>
        } @else {
          <p class="lead">
            Use al menos {{ minLength }} caracteres. El enlace solo sirve una vez y al guardar se
            cierran las sesiones abiertas de su cuenta.
          </p>

          <form class="form-grid" [formGroup]="form" (ngSubmit)="submit()">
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
              <label for="confirm">Repita la contraseña</label>
              <input
                id="confirm"
                type="password"
                formControlName="confirm"
                autocomplete="new-password"
              />
            </div>

            @if (error(); as currentError) {
              <div class="error-box" role="alert">{{ currentError }}</div>
            }

            <div class="actions">
              <button class="btn" type="submit" [disabled]="isSubmitting()">
                {{ isSubmitting() ? 'Guardando...' : 'Guardar contraseña' }}
              </button>
            </div>
          </form>
        }
      </article>
    </section>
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

  readonly form = this.fb.nonNullable.group(
    {
      password: [
        '',
        [
          Validators.required,
          Validators.minLength(PASSWORD_MIN_LENGTH),
          Validators.maxLength(PASSWORD_MAX_LENGTH),
        ],
      ],
      confirm: ['', [Validators.required]],
    },
    { validators: passwordsMatch },
  );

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
      this.error.set(
        error instanceof Error ? error.message : 'No se pudo actualizar la contraseña.',
      );
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private validationError(): string | null {
    const password = this.form.controls.password;

    if (password.hasError('required') || password.hasError('minlength')) {
      return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
    }

    if (password.hasError('maxlength')) {
      return `La contraseña no puede superar ${PASSWORD_MAX_LENGTH} caracteres.`;
    }

    if (this.form.hasError('mismatch') || this.form.controls.confirm.invalid) {
      return 'Las contraseñas no coinciden.';
    }

    return null;
  }
}
