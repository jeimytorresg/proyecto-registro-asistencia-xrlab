import { inject, Injectable, InjectionToken } from '@angular/core';

export const REFRESH_TOKEN_KEY = 'xrlab.refreshToken';

/** El access token se da por vencido un poco antes, para no enviarlo justo cuando expira. */
const ACCESS_TOKEN_SKEW_MS = 30_000;

const MS_PER_SECOND = 1_000;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  /** Vida del access token, en segundos. */
  expiresIn: number;
}

/**
 * Dónde se guarda el refresh token. sessionStorage: sobrevive a recargar la pestaña y se borra al cerrarla.
 * `null` si el navegador no lo permite; en ese caso el token queda solo en memoria.
 */
export const REFRESH_TOKEN_STORAGE = new InjectionToken<Storage | null>('REFRESH_TOKEN_STORAGE', {
  providedIn: 'root',
  factory: () => {
    try {
      return globalThis.sessionStorage ?? null;
    } catch {
      return null;
    }
  },
});

interface AccessToken {
  token: string;
  expiresAt: number;
}

/** Guarda los tokens de la sesión: el access token solo en memoria y el refresh token en `REFRESH_TOKEN_STORAGE`. */
@Injectable({ providedIn: 'root' })
export class TokenStore {
  private readonly storage = inject(REFRESH_TOKEN_STORAGE);

  private access: AccessToken | null = null;

  /** Respaldo cuando el storage no existe o rechaza la escritura (cuota, modo privado). */
  private memoryRefreshToken: string | null = null;

  save(tokens: IssuedTokens): void {
    this.access = {
      token: tokens.accessToken,
      expiresAt: Date.now() + tokens.expiresIn * MS_PER_SECOND,
    };
    this.memoryRefreshToken = tokens.refreshToken;

    try {
      this.storage?.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
    } catch {
      // Sin storage la sesión sigue en memoria; solo se pierde al recargar la pestaña. El token anterior
      // ya está rotado: si quedara guardado, al recargar se reusaría y el backend revocaría la familia.
      this.removeStored();
    }
  }

  /** El access token si todavía le queda margen; `null` si hay que renovarlo. */
  validAccessToken(): string | null {
    if (!this.access || this.access.expiresAt - ACCESS_TOKEN_SKEW_MS <= Date.now()) {
      return null;
    }

    return this.access.token;
  }

  refreshToken(): string | null {
    if (this.memoryRefreshToken) {
      return this.memoryRefreshToken;
    }

    try {
      return this.storage?.getItem(REFRESH_TOKEN_KEY) ?? null;
    } catch {
      return null;
    }
  }

  clear(): void {
    this.access = null;
    this.memoryRefreshToken = null;
    this.removeStored();
  }

  private removeStored(): void {
    try {
      this.storage?.removeItem(REFRESH_TOKEN_KEY);
    } catch {
      // Si no se puede borrar del storage, el backend igual revoca el token en el logout.
    }
  }
}
