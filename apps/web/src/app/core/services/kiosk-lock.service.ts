import { Injectable, signal } from '@angular/core';

/**
 * Estado del bloqueo del kiosko. Mientras hay una sesión de kiosko abierta y bloqueada,
 * la cabecera global (Volver al panel, Salir) se oculta y no se puede salir de /kiosk.
 */
@Injectable({ providedIn: 'root' })
export class KioskLock {
  private readonly lockedSignal = signal(false);

  readonly locked = this.lockedSignal.asReadonly();

  lock(): void {
    this.lockedSignal.set(true);
  }

  unlock(): void {
    this.lockedSignal.set(false);
  }
}
