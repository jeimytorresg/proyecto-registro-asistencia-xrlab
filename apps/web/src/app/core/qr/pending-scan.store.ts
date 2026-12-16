import { inject, Injectable, InjectionToken } from '@angular/core';

const PENDING_SCAN_KEY = 'xrlab.pendingScan';

const PENDING_SCAN_MAX_AGE_MS = 120_000;

interface PendingScan {
  token: string;
  savedAt: number;
}

export const PENDING_SCAN_STORAGE = new InjectionToken<Storage | null>('PENDING_SCAN_STORAGE', {
  providedIn: 'root',
  factory: () => {
    try {
      return globalThis.sessionStorage ?? null;
    } catch {
      return null;
    }
  },
});

@Injectable({ providedIn: 'root' })
export class PendingScanStore {
  private readonly storage = inject(PENDING_SCAN_STORAGE);

  private memory: PendingScan | null = null;

  save(token: string): void {
    const entry: PendingScan = { token, savedAt: Date.now() };
    this.memory = entry;

    try {
      this.storage?.setItem(PENDING_SCAN_KEY, JSON.stringify(entry));
    } catch {
      this.removeStored();
    }
  }

  take(): string | null {
    const entry = this.memory ?? this.readStored();

    this.memory = null;
    this.removeStored();

    if (!entry || Date.now() - entry.savedAt > PENDING_SCAN_MAX_AGE_MS) {
      return null;
    }

    return entry.token;
  }

  private readStored(): PendingScan | null {
    try {
      const raw = this.storage?.getItem(PENDING_SCAN_KEY);

      if (!raw) {
        return null;
      }

      const parsed: unknown = JSON.parse(raw);

      return isPendingScan(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  private removeStored(): void {
    try {
      this.storage?.removeItem(PENDING_SCAN_KEY);
    } catch {
      this.memory = null;
    }
  }
}

function isPendingScan(value: unknown): value is PendingScan {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<PendingScan>;

  return (
    typeof candidate.token === 'string' &&
    candidate.token.length > 0 &&
    typeof candidate.savedAt === 'number'
  );
}
