import { Injectable } from '@angular/core';

const ACCESS_TOKEN_SKEW_MS = 30_000;

const MS_PER_SECOND = 1_000;

export interface IssuedTokens {
  accessToken: string;
  expiresIn: number;
}

interface AccessToken {
  token: string;
  expiresAt: number;
}

@Injectable({ providedIn: 'root' })
export class TokenStore {
  private access: AccessToken | null = null;

  save(tokens: IssuedTokens): void {
    this.access = {
      token: tokens.accessToken,
      expiresAt: Date.now() + tokens.expiresIn * MS_PER_SECOND,
    };
  }

  validAccessToken(): string | null {
    if (!this.access || this.access.expiresAt - ACCESS_TOKEN_SKEW_MS <= Date.now()) {
      return null;
    }

    return this.access.token;
  }

  clear(): void {
    this.access = null;
  }
}
