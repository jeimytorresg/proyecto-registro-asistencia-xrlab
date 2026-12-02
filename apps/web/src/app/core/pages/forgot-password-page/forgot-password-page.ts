import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';

@Component({
  selector: 'app-forgot-password-page',
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="placeholder-layout">
      <article class="card hero-card">
        <p class="eyebrow">Cuenta XRLAB</p>
        <h1>Restablecer contraseña</h1>
        <p class="lead">Le enviaremos un enlace para definir una contraseña nueva.</p>

        @if (sent(); as sentMessage) {
          <div class="success-box" role="status">{{ sentMessage }}</div>
        } @else {
          <form class="form-grid" [formGroup]="form" (ngSubmit)="submit()">
            <div class="field">
              <label for="email">Correo institucional</label>
              <input id="email" type="email" formControlName="email" autocomplete="email" />
            </div>

            @if (error(); as currentError) {
              <div class="error-box" role="alert">{{ currentError }}</div>
            }

            <div class="actions">
              <button class="btn" type="submit" [disabled]="isSubmitting()">
                {{ isSubmitting() ? 'Enviando...' : 'Enviar enlace' }}
              </button>
            </div>
          </form>
        }

        <p class="lead"><a routerLink="/login">Volver al inicio de sesión</a></p>
      </article>
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPasswordPage {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);

  readonly isSubmitting = signal(false);
  readonly error = signal<string | null>(null);
  readonly sent = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
  });

  async submit(): Promise<void> {
    if (this.isSubmitting()) {
      return;
    }

    if (this.form.invalid) {
      this.error.set('Ingrese un correo válido.');

      return;
    }

    this.isSubmitting.set(true);
    this.error.set(null);

    try {
      this.sent.set(await this.auth.forgotPassword(this.form.controls.email.value));
    } catch (error) {
      this.error.set(
        error instanceof Error ? error.message : 'No se pudo solicitar el restablecimiento.',
      );
    } finally {
      this.isSubmitting.set(false);
    }
  }
}
