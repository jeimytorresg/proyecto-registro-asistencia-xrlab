import { inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';
import { KioskLock } from '../services/kiosk-lock.service';

/** Impide salir de /kiosk (botón atrás, enlaces) mientras el kiosko está bloqueado. */
export const kioskLockGuard: CanDeactivateFn<unknown> = () => !inject(KioskLock).locked();
