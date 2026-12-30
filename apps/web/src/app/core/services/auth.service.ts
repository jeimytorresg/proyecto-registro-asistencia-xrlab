import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { apiErrorMessage, isSessionRejected } from '../http/api-errors';
import { apiUrl } from '../http/api-url';
import type {
  AccessStatus,
  ApiResponse,
  ApiSuccess,
  AuthSession,
  SessionTokens,
  UserProfile,
} from '../models/auth.models';
import { TokenStore } from './token-store.service';

type AuthStatus = 'loading' | 'anonymous' | 'authenticated' | 'error';

interface AuthState {
  status: AuthStatus;
  session: AuthSession | null;
  error: string | null;
}

const ANONYMOUS: AuthState = { status: 'anonymous', session: null, error: null };

const WITH_SESSION_COOKIE = { withCredentials: true } as const;

const SESSION_RENEWAL_LOCK = 'xrlab.sessionRenewal';

async function oneTabAtATime<T>(task: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;

  return locks ? await locks.request(SESSION_RENEWAL_LOCK, task) : task();
}

export class SessionExpiredError extends Error {
  constructor(message = 'Tu sesión expiró. Vuelve a iniciar sesión.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tokens = inject(TokenStore);

  private readonly stateSignal = signal<AuthState>({
    status: 'loading',
    session: null,
    error: null,
  });

  private restorePromise: Promise<void> | null = null;

  private renewInFlight: Promise<string> | null = null;

  private generation = 0;

  readonly state = this.stateSignal.asReadonly();

  readonly session = computed(() => this.state().session);

  readonly role = computed(() => this.state().session?.role ?? null);

  readonly isAuthenticated = computed(
    () => this.state().status === 'authenticated' && !!this.state().session,
  );

  waitUntilReady(): Promise<void> {
    this.restorePromise ??= this.restore();

    return this.restorePromise;
  }

  async login(email: string, password: string): Promise<AuthSession> {
    this.generation += 1;
    const generation = this.generation;
    this.stateSignal.set({ status: 'loading', session: null, error: null });

    let issued: SessionTokens;

    try {
      issued = (
        await this.post<SessionTokens>(
          '/auth/login',
          { email: email.trim(), password },
          WITH_SESSION_COOKIE,
        )
      ).data;
    } catch (error) {
      if (generation !== this.generation) {
        throw new SessionExpiredError();
      }

      this.tokens.clear();
      const message = apiErrorMessage(error, 'No pudimos iniciar tu sesión. Inténtalo de nuevo.');
      this.stateSignal.set({ status: 'error', session: null, error: message });

      throw new Error(message);
    }

    if (generation !== this.generation) {
      void this.revokeRemotely();
      throw new SessionExpiredError();
    }

    return this.acceptSession(issued);
  }

  async logout(): Promise<void> {
    this.generation += 1;
    this.tokens.clear();
    this.stateSignal.set(ANONYMOUS);

    await this.revokeRemotely();
    await this.router.navigate(['/login']);
  }

  async refreshSession(): Promise<AuthSession | null> {
    if (this.state().status === 'anonymous') {
      return null;
    }

    const generation = this.generation;
    const response = await firstValueFrom(
      this.http.get<ApiResponse<AuthSession>>(apiUrl('/auth/session-check')),
    );

    if (generation !== this.generation) {
      return null;
    }

    if (!response.ok) {
      throw new Error(response.error.message);
    }

    this.stateSignal.set({ status: 'authenticated', session: response.data, error: null });

    return response.data;
  }

  async getAccessToken(options: { rejected?: string } = {}): Promise<string> {
    const current = this.tokens.validAccessToken();

    if (current && current !== options.rejected) {
      return current;
    }

    if (this.state().status === 'anonymous') {
      throw new SessionExpiredError();
    }

    return this.renew();
  }

  async verifyPassword(password: string): Promise<void> {
    try {
      await this.post<{ verified: true }>('/auth/verify-password', { password });
    } catch (error) {
      throw new Error(apiErrorMessage(error, 'No pudimos verificar la contraseña.'));
    }
  }

  async setPassword(token: string, password: string): Promise<string> {
    try {
      const response = await this.post<null>('/auth/set-password', { token, password });

      return response.message;
    } catch (error) {
      throw new Error(apiErrorMessage(error, 'No pudimos guardar la contraseña.'));
    }
  }

  async getAccessStatus(email: string): Promise<AccessStatus> {
    try {
      const response = await this.post<{ status: AccessStatus }>('/auth/access-status', {
        email: email.trim(),
      });

      return response.data.status;
    } catch (error) {
      throw new Error(
        apiErrorMessage(error, 'No pudimos verificar tu correo. Inténtalo de nuevo.'),
      );
    }
  }

  async requestPasswordLink(email: string): Promise<void> {
    try {
      await this.post<null>('/auth/forgot-password', { email: email.trim() });
    } catch (error) {
      throw new Error(apiErrorMessage(error, 'No pudimos enviarte el enlace. Inténtalo de nuevo.'));
    }
  }

  async completeFirstAccess(
    email: string,
    password: string,
    passwordConfirmation: string,
  ): Promise<void> {
    try {
      await this.post<{ email: string }>('/auth/first-access', {
        email: email.trim(),
        password,
        passwordConfirmation,
      });
    } catch (error) {
      throw new Error(
        apiErrorMessage(error, 'No pudimos crear tu contraseña. Inténtalo de nuevo.'),
      );
    }
  }

  private async restore(): Promise<void> {
    try {
      await this.renew();
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        this.stateSignal.set(ANONYMOUS);
        return;
      }

      this.stateSignal.set({
        status: 'error',
        session: null,
        error: apiErrorMessage(error, 'No pudimos recuperar tu sesión.'),
      });
    }
  }

  private renew(): Promise<string> {
    this.renewInFlight ??= this.requestRenewal().finally(() => {
      this.renewInFlight = null;
    });

    return this.renewInFlight;
  }

  private async requestRenewal(): Promise<string> {
    const generation = this.generation;
    let issued: SessionTokens;

    try {
      issued = (
        await oneTabAtATime(() => this.post<SessionTokens>('/auth/refresh', {}, WITH_SESSION_COOKIE))
      ).data;
    } catch (error) {
      if (generation !== this.generation) {
        throw new SessionExpiredError();
      }

      if (isSessionRejected(error)) {
        this.handleSessionLost();
        throw new SessionExpiredError(
          apiErrorMessage(error, 'Tu sesión expiró. Vuelve a iniciar sesión.'),
        );
      }

      throw new Error(apiErrorMessage(error, 'No pudimos renovar tu sesión.'));
    }

    if (generation !== this.generation) {
      void this.revokeRemotely();
      throw new SessionExpiredError();
    }

    this.acceptSession(issued);

    return issued.accessToken;
  }

  private acceptSession(issued: SessionTokens): AuthSession {
    const session = toSession(issued.user);

    this.tokens.save(issued);
    this.stateSignal.set({ status: 'authenticated', session, error: null });

    return session;
  }

  private handleSessionLost(): void {
    const wasAuthenticated = this.state().status === 'authenticated';

    this.generation += 1;
    this.tokens.clear();
    this.stateSignal.set(ANONYMOUS);

    if (wasAuthenticated) {
      void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
    }
  }

  private async revokeRemotely(): Promise<void> {
    try {
      await this.post<null>('/auth/logout', {}, WITH_SESSION_COOKIE);
    } catch {
      this.tokens.clear();
    }
  }

  private async post<T>(
    path: string,
    body: object,
    options: { withCredentials?: boolean } = {},
  ): Promise<ApiSuccess<T>> {
    const response = await firstValueFrom(
      this.http.post<ApiResponse<T>>(apiUrl(path), body, options),
    );

    if (!response.ok) {
      throw new Error(response.error.message);
    }

    return response;
  }
}

function toSession(user: UserProfile): AuthSession {
  return { uid: user.id, email: user.email, role: user.role, profile: user };
}
