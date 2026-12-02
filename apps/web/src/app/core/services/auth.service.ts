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

/** La sesión no existe o el backend la rechazó: hay que volver a iniciar sesión. */
export class SessionExpiredError extends Error {
  constructor(message = 'Tu sesión expiró. Vuelve a iniciar sesión.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

/**
 * Sesión contra la API de XRLAB: access token corto en memoria y refresh token rotativo en sessionStorage.
 * El `authInterceptor` pide aquí el token para cada llamada a la API.
 */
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

  /** Renovación en curso. Se comparte para que el refresh token (de un solo uso) no se envíe dos veces. */
  private renewInFlight: Promise<string> | null = null;

  /** Cambia con cada login y logout; descarta las renovaciones que terminan después. */
  private generation = 0;

  readonly state = this.stateSignal.asReadonly();

  readonly session = computed(() => this.state().session);

  readonly role = computed(() => this.state().session?.role ?? null);

  readonly isAuthenticated = computed(
    () => this.state().status === 'authenticated' && !!this.state().session,
  );

  /** Restaura la sesión guardada al recargar la pestaña. Se ejecuta una sola vez y nunca lanza. */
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
      issued = (await this.post<SessionTokens>('/auth/login', { email: email.trim(), password }))
        .data;
    } catch (error) {
      if (generation !== this.generation) {
        // Un logout o un login posterior ya decidió el estado: este error no debe pisarlo.
        throw new SessionExpiredError();
      }

      this.tokens.clear();
      const message = apiErrorMessage(error, 'No pudimos iniciar tu sesión. Inténtalo de nuevo.');
      this.stateSignal.set({ status: 'error', session: null, error: message });

      throw new Error(message);
    }

    if (generation !== this.generation) {
      void this.revokeRemotely(issued.refreshToken);
      throw new SessionExpiredError();
    }

    return this.acceptSession(issued);
  }

  /** Cierra la sesión local de inmediato; la revocación en el backend no bloquea la navegación. */
  async logout(): Promise<void> {
    const refreshToken = this.tokens.refreshToken();

    this.generation += 1;
    this.tokens.clear();
    this.stateSignal.set(ANONYMOUS);

    if (refreshToken) {
      void this.revokeRemotely(refreshToken);
    }

    await this.router.navigate(['/login']);
  }

  /** Valida la sesión contra el backend (perfil activo y rol vigente). La usa el guard en cada navegación. */
  async refreshSession(): Promise<AuthSession | null> {
    if (!this.tokens.refreshToken()) {
      this.stateSignal.set(ANONYMOUS);

      return null;
    }

    const generation = this.generation;
    const response = await firstValueFrom(
      this.http.get<ApiResponse<AuthSession>>(apiUrl('/auth/session-check')),
    );

    if (generation !== this.generation) {
      // La sesión cambió (logout o login) mientras se validaba: esta respuesta ya no aplica.
      return null;
    }

    if (!response.ok) {
      throw new Error(response.error.message);
    }

    this.stateSignal.set({ status: 'authenticated', session: response.data, error: null });

    return response.data;
  }

  /**
   * Access token vigente; si venció, lo renueva. `rejected` es el token que el backend acaba de rechazar
   * con 401: si sigue siendo el actual, se renueva aunque localmente parezca vigente.
   */
  async getAccessToken(options: { rejected?: string } = {}): Promise<string> {
    const current = this.tokens.validAccessToken();

    if (current && current !== options.rejected) {
      return current;
    }

    return this.renew();
  }

  /** Define la contraseña con el token de un solo uso que llega por correo (invitación o reset). */
  async setPassword(token: string, password: string): Promise<string> {
    try {
      const response = await this.post<null>('/auth/set-password', { token, password });

      return response.message;
    } catch (error) {
      throw new Error(apiErrorMessage(error, 'No pudimos guardar la contraseña.'));
    }
  }

  /** Indica si el correo debe crear su contraseña (primer ingreso) o iniciar sesión normalmente. */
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

  /** Primer ingreso: guarda la contraseña de la cuenta. Después se inicia sesión con `login`. */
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
    if (!this.tokens.refreshToken()) {
      this.stateSignal.set(ANONYMOUS);

      return;
    }

    try {
      await this.renew();
    } catch (error) {
      if (!(error instanceof SessionExpiredError)) {
        this.stateSignal.set({
          status: 'error',
          session: null,
          error: apiErrorMessage(error, 'No pudimos recuperar tu sesión.'),
        });
      }
    }
  }

  private renew(): Promise<string> {
    this.renewInFlight ??= this.requestRenewal().finally(() => {
      this.renewInFlight = null;
    });

    return this.renewInFlight;
  }

  private async requestRenewal(): Promise<string> {
    const refreshToken = this.tokens.refreshToken();

    if (!refreshToken) {
      throw new SessionExpiredError();
    }

    const generation = this.generation;
    let issued: SessionTokens;

    try {
      issued = (await this.post<SessionTokens>('/auth/refresh', { refreshToken })).data;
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

      // Falla de red o del servidor: se conserva el refresh token para reintentar.
      throw new Error(apiErrorMessage(error, 'No pudimos renovar tu sesión.'));
    }

    if (generation !== this.generation) {
      // Hubo un logout o un login mientras tanto: este token nuevo sobra.
      void this.revokeRemotely(issued.refreshToken);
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

  /** El backend rechazó el refresh token. Si había una sesión abierta, se lleva al login para no dejar la vista rota. */
  private handleSessionLost(): void {
    const wasAuthenticated = this.state().status === 'authenticated';

    this.generation += 1;
    this.tokens.clear();
    this.stateSignal.set(ANONYMOUS);

    if (wasAuthenticated) {
      void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
    }
  }

  private async revokeRemotely(refreshToken: string): Promise<void> {
    try {
      await this.post<null>('/auth/logout', { refreshToken });
    } catch {
      // Mejor esfuerzo: si falla, el token vence solo y la sesión local ya se cerró.
    }
  }

  private async post<T>(path: string, body: object): Promise<ApiSuccess<T>> {
    const response = await firstValueFrom(this.http.post<ApiResponse<T>>(apiUrl(path), body));

    if (!response.ok) {
      throw new Error(response.error.message);
    }

    return response;
  }
}

function toSession(user: UserProfile): AuthSession {
  return { uid: user.id, email: user.email, role: user.role, profile: user };
}
