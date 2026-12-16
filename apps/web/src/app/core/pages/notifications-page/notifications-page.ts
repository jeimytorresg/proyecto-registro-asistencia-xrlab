import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BellOff } from 'lucide-angular';
import type { AppNotification } from '../../models/notification.models';
import { isInternalPath, NotificationsService } from '../../services/notifications.service';
import { fmt } from '../../../shared/format';
import { Alert, EmptyState } from '../../../shared/ui';

const PAGE_SIZE = 20;
const LOAD_ERROR = 'No pudimos cargar tus avisos. Inténtalo de nuevo.';

/** Lista de avisos de la persona: fuera de horario, horas que faltan, avances revisados… */
@Component({
  selector: 'app-notifications-page',
  imports: [Alert, EmptyState],
  templateUrl: './notifications-page.html',
  styleUrl: './notifications-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationsPage {
  private readonly notifications = inject(NotificationsService);
  private readonly router = inject(Router);
  /** Cada carga lleva un número; si llega la respuesta de una carga anterior (cambió el filtro), se descarta. */
  private loadSeq = 0;

  readonly fmt = fmt;
  readonly icons = { empty: BellOff };
  readonly unread = this.notifications.unread;
  readonly rows = signal<AppNotification[] | null>(null);
  readonly total = signal(0);
  readonly unreadOnly = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  async load(append = false): Promise<void> {
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.error.set(null);

    try {
      const page = await this.notifications.list({
        unreadOnly: this.unreadOnly(),
        limit: PAGE_SIZE,
        offset: append ? (this.rows() ?? []).length : 0,
      });

      if (seq !== this.loadSeq) {
        return;
      }

      this.rows.set(append ? appendUnique(this.rows() ?? [], page.rows) : page.rows);
      this.total.set(page.total);
    } catch (error) {
      if (seq === this.loadSeq) {
        this.error.set(error instanceof Error ? error.message : LOAD_ERROR);
      }
    } finally {
      if (seq === this.loadSeq) {
        this.loading.set(false);
      }
    }
  }

  toggleUnreadOnly(): void {
    this.unreadOnly.update((value) => !value);
    void this.load();
  }

  hasMore(): boolean {
    return (this.rows() ?? []).length < this.total();
  }

  async open(item: AppNotification): Promise<void> {
    if (!item.readAt) {
      await this.markRead(item);
    }

    if (isInternalPath(item.linkPath)) {
      await this.router.navigateByUrl(item.linkPath);
    }
  }

  async markRead(item: AppNotification): Promise<void> {
    try {
      await this.notifications.markRead(item.id);
      this.rows.update((rows) =>
        (rows ?? []).map((row) =>
          row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row,
        ),
      );
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : LOAD_ERROR);
    }
  }

  async markAllRead(): Promise<void> {
    try {
      await this.notifications.markAllRead();
      const now = new Date().toISOString();
      this.rows.update((rows) =>
        (rows ?? []).map((row) => (row.readAt ? row : { ...row, readAt: now })),
      );
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : LOAD_ERROR);
    }
  }
}

/** Con paginación por offset, un aviso nuevo corre la lista y la página siguiente puede repetir uno ya mostrado. */
function appendUnique(current: AppNotification[], next: AppNotification[]): AppNotification[] {
  const seen = new Set(current.map((row) => row.id));

  return [...current, ...next.filter((row) => !seen.has(row.id))];
}
