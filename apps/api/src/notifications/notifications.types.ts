import type { QueryResult, QueryResultRow } from 'pg';

/** Tipos de aviso; deben coincidir con el CHECK de `notifications.type` (migración 0009). */
export const NOTIFICATION_TYPES = [
  'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
  'WEEKLY_HOURS_DEFICIT',
  'WEEKLY_HOURS_DEFICIT_DIGEST',
  'REMOTE_PROGRESS_SUBMITTED',
  'REMOTE_PROGRESS_REVIEWED',
  'SCHEDULE_CHANGED',
  'DAILY_ABSENCE',
  'DAILY_ABSENCE_DIGEST',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Algo que ejecuta SQL: el pool (`DatabaseService`) o el cliente de una transacción en curso. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<R>>;
}

/**
 * A quién avisar. Sin `userProfileId` (p. ej. un docente sin cuenta) solo recibe el correo;
 * sin `email`, solo el aviso en el panel.
 */
export interface NotificationRecipient {
  userProfileId: string | null;
  email: string | null;
}

export interface NotificationEmail {
  /** Nombre corto de la plantilla, para saber de dónde salió cada correo. */
  template: string;
  subject: string;
  text: string;
}

export interface NotifyInput {
  recipients: readonly NotificationRecipient[];
  type: NotificationType;
  title: string;
  body: string;
  /** Ruta interna del panel (empieza con `/`); nunca una URL armada con texto del usuario. */
  linkPath?: string | null;
  entity?: { type: string; id: string } | null;
  /** Identifica el evento: el mismo aviso no se repite a la misma persona. */
  dedupeKey: string;
  email?: NotificationEmail | null;
}

export interface NotifyResult {
  notificationsCreated: number;
  /** Ids de los correos encolados; se pueden enviar enseguida con `trySendNow` después del COMMIT. */
  emailIds: string[];
}

export interface NotificationView {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  linkPath: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  rows: NotificationView[];
  total: number;
  unread: number;
}

export interface EmailDeliverySummary {
  sent: number;
  retried: number;
  failed: number;
  skipped: number;
  /** Quedaron en la cola porque se llegó al tope diario de correos. */
  deferredByDailyLimit: boolean;
}
