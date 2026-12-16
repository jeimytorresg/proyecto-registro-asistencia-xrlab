import { inject, Injectable, InjectionToken } from '@angular/core';

const KIOSK_LOCK_KEY = 'xrlab.kioskLock';

const LOCKED = '1';

export const KIOSK_LOCK_STORAGE = new InjectionToken<Storage | null>('KIOSK_LOCK_STORAGE', {
  providedIn: 'root',
  factory: () => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  },
});

@Injectable({ providedIn: 'root' })
export class KioskLockStore {
  private readonly storage = inject(KIOSK_LOCK_STORAGE);

  private lockedInMemory = false;

  isLocked(): boolean {
    return this.lockedInMemory || this.readStored() === LOCKED;
  }

  lock(): void {
    this.lockedInMemory = true;
    this.writeStored(() => this.storage?.setItem(KIOSK_LOCK_KEY, LOCKED));
  }

  unlock(): void {
    this.lockedInMemory = false;
    this.writeStored(() => this.storage?.removeItem(KIOSK_LOCK_KEY));
  }

  private readStored(): string | null {
    try {
      return this.storage?.getItem(KIOSK_LOCK_KEY) ?? null;
    } catch {
      return null;
    }
  }

  private writeStored(write: () => void): boolean {
    try {
      write();
      return true;
    } catch {
      return false;
    }
  }
}
