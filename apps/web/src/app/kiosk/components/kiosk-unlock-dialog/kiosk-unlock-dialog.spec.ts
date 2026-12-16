import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';
import { KioskUnlock, KioskUnlockDialog } from './kiosk-unlock-dialog';

describe('KioskUnlockDialog', () => {
  const close = vi.fn();
  const verifyPassword = vi.fn<(password: string) => Promise<void>>();

  function createDialog(): KioskUnlockDialog {
    TestBed.configureTestingModule({
      imports: [KioskUnlockDialog],
      providers: [
        { provide: DialogRef, useValue: { close } },
        {
          provide: AuthService,
          useValue: { verifyPassword, session: signal({ email: 'docente@xrlab.test' }) },
        },
      ],
    });

    const fixture = TestBed.createComponent(KioskUnlockDialog);
    fixture.detectChanges();

    return fixture.componentInstance;
  }

  beforeEach(() => {
    close.mockReset();
    verifyPassword.mockReset();
  });

  it('muestra el correo de la cuenta que abrió el kiosko', () => {
    expect(createDialog().email).toBe('docente@xrlab.test');
  });

  it('con la contraseña correcta cierra el diálogo confirmando', async () => {
    verifyPassword.mockResolvedValue(undefined);
    const dialog = createDialog();
    dialog.form.controls.password.setValue('secreto');

    await dialog.submit();

    expect(verifyPassword).toHaveBeenCalledWith('secreto');
    expect(close).toHaveBeenCalledWith(true);
  });

  it('con la contraseña incorrecta muestra el error, limpia el campo y no cierra', async () => {
    verifyPassword.mockRejectedValue(new Error('La contraseña no es correcta.'));
    const dialog = createDialog();
    dialog.form.controls.password.setValue('mala');

    await dialog.submit();

    expect(dialog.error()).toBe('La contraseña no es correcta.');
    expect(dialog.form.controls.password.value).toBe('');
    expect(dialog.isVerifying()).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it('sin contraseña pide escribirla sin llamar a la API', async () => {
    const dialog = createDialog();

    await dialog.submit();

    expect(dialog.error()).toBe('Escribe la contraseña.');
    expect(verifyPassword).not.toHaveBeenCalled();
  });
});

describe('KioskUnlock', () => {
  function askWith(result: boolean | undefined): Promise<boolean> {
    const closed = new Subject<boolean | undefined>();
    const open = vi.fn().mockReturnValue({ closed });
    TestBed.configureTestingModule({ providers: [{ provide: Dialog, useValue: { open } }] });

    const answer = TestBed.inject(KioskUnlock).ask();
    closed.next(result);

    return answer;
  }

  it('devuelve true solo si la contraseña se verificó', async () => {
    await expect(askWith(true)).resolves.toBe(true);
  });

  it('cancelar o cerrar con Esc devuelve false', async () => {
    await expect(askWith(undefined)).resolves.toBe(false);
  });
});
