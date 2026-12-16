import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, Injectable, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { Alert } from '../../../shared/ui';

@Component({
  selector: 'app-kiosk-unlock-dialog',
  imports: [ReactiveFormsModule, Alert],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <h2 id="kiosk-unlock-title">Desbloquear el kiosko</h2>
      <p id="kiosk-unlock-message">
        Escribe la contraseña de {{ email }} para salir del modo kiosko.
      </p>

      <div class="field">
        <label for="kioskUnlockPassword">Contraseña</label>
        <input
          id="kioskUnlockPassword"
          type="password"
          formControlName="password"
          autocomplete="current-password"
          [attr.aria-invalid]="error() ? 'true' : null"
        />
      </div>

      @if (error(); as message) {
        <app-alert kind="err">{{ message }}</app-alert>
      }

      <div class="actions">
        <button
          class="btn secondary"
          type="button"
          [disabled]="isVerifying()"
          (click)="ref.close(false)"
        >
          Cancelar
        </button>
        <button
          class="btn"
          type="submit"
          [disabled]="isVerifying()"
          [attr.aria-busy]="isVerifying()"
        >
          {{ isVerifying() ? 'Verificando…' : 'Desbloquear' }}
        </button>
      </div>
    </form>
  `,
  styles: `
    :host {
      display: block;
      width: min(92vw, 28rem);
      padding: var(--s-5);
      border-radius: var(--r-sheet);
      background: var(--surface);
      box-shadow: var(--shadow-float);
    }

    form {
      display: grid;
      gap: var(--s-4);
    }

    h2 {
      margin: 0;
      font-size: var(--fs-title);
    }

    p {
      margin: 0;
      color: var(--ink-2);
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--s-3);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KioskUnlockDialog {
  readonly ref = inject<DialogRef<boolean>>(DialogRef);

  private readonly auth = inject(AuthService);

  readonly email = this.auth.session()?.email ?? 'la cuenta que abrió el kiosko';
  readonly error = signal<string | null>(null);
  readonly isVerifying = signal(false);

  readonly form = inject(FormBuilder).nonNullable.group({
    password: ['', [Validators.required]],
  });

  async submit(): Promise<void> {
    const password = this.form.controls.password.value;

    if (this.isVerifying()) {
      return;
    }

    if (!password) {
      this.error.set('Escribe la contraseña.');
      return;
    }

    this.isVerifying.set(true);
    this.error.set(null);

    try {
      await this.auth.verifyPassword(password);
      this.ref.close(true);
    } catch (error) {
      this.form.controls.password.reset('');
      this.error.set(
        error instanceof Error ? error.message : 'No pudimos verificar la contraseña.',
      );
    } finally {
      this.isVerifying.set(false);
    }
  }
}

@Injectable({ providedIn: 'root' })
export class KioskUnlock {
  private readonly dialog = inject(Dialog);

  async ask(): Promise<boolean> {
    const ref = this.dialog.open<boolean>(KioskUnlockDialog, {
      role: 'dialog',
      ariaLabelledBy: 'kiosk-unlock-title',
      ariaDescribedBy: 'kiosk-unlock-message',
      backdropClass: 'xr-backdrop',
      autoFocus: '#kioskUnlockPassword',
    });

    return (await firstValueFrom(ref.closed)) === true;
  }
}
