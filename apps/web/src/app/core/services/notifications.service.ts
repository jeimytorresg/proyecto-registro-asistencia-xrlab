import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import type { ApiResponse } from '../models/auth.models';
import type { NotificationPage } from '../models/notification.models';
import { ApiClientService } from './api-client.service';
import { AuthService } from './auth.service';
import { KioskLockStore } from './kiosk-lock.store';

/** Cada cuánto se revisa si hay avisos nuevos, solo con la pestaña visible. */
export const NOTIFICATIONS_POLL_MS = 120_000;

export interface NotificationListParams {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * Avisos del panel. Mantiene el contador de no leídos (se revisa al navegar y cada 2 minutos con la pestaña
 * visible) y ofrece la lista y las acciones de marcar como leído.
 */
@Injectable({
  providedIn: 'root',
})
export class NotificationsService {
  private readonly api = inject(ApiClientService);
  private readonly auth = inject(AuthService);
  private readonly kioskLock = inject(KioskLockStore);
  /** Usuario cuyo contador se está pidiendo; evita pedirlo dos veces a la vez. */
  private inFlightFor: string | null = null;

  readonly unread = signal(0);

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => void this.refresh());

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !this.kioskLock.isLocked()) {
        void this.refresh();
      }
    }, NOTIFICATIONS_POLL_MS);

    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    void this.refresh();
  }

  /** Actualiza el contador. Sin sesión queda en 0. */
  async refresh(): Promise<void> {
    const userId = this.auth.isAuthenticated() ? (this.auth.session()?.uid ?? null) : null;

    if (!userId) {
      this.unread.set(0);
      return;
    }

    if (this.inFlightFor === userId) {
      return;
    }

    this.inFlightFor = userId;

    try {
      const response = await this.api.get<{ unread: number }>('/notifications/unread-count');

      // Si mientras tanto se cerró la sesión o entró otra persona, este número ya no le corresponde.
      if (response.ok && this.auth.session()?.uid === userId) {
        this.unread.set(response.data.unread);
      }
    } catch {
      // Es un contador de fondo: si falla la red se conserva el último valor y se reintenta en la próxima vuelta.
    } finally {
      if (this.inFlightFor === userId) {
        this.inFlightFor = null;
      }
    }
  }

  async list(params: NotificationListParams = {}): Promise<NotificationPage> {
    const query = new URLSearchParams({
      unreadOnly: String(params.unreadOnly ?? false),
      limit: String(params.limit ?? 20),
      offset: String(params.offset ?? 0),
    });
    const page = unwrap(await this.api.get<NotificationPage>(`/notifications?${query.toString()}`));

    this.unread.set(page.unread);
    return page;
  }

  async markRead(id: string): Promise<void> {
    unwrap(
      await this.api.post<{ id: string; readAt: string }, object>(
        `/notifications/${encodeURIComponent(id)}/read`,
        {},
      ),
    );
    this.unread.update((count) => Math.max(0, count - 1));
  }

  async markAllRead(): Promise<void> {
    unwrap(await this.api.post<{ updated: number }, object>('/notifications/read-all', {}));
    this.unread.set(0);
  }
}

function unwrap<T>(response: ApiResponse<T>): T {
  if (!response.ok) {
    throw new Error(response.error.message);
  }

  return response.data;
}

/** Solo se navega a rutas internas del panel (nunca a una URL externa ni a `//dominio`). */
export function isInternalPath(path: string | null): path is string {
  return (
    typeof path === 'string' &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.includes('\\')
  );
}
