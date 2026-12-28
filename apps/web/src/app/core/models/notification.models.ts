export type NotificationType =
  | 'SCHEDULE_OUT_OF_RANGE_OBSERVATION'
  | 'WEEKLY_HOURS_DEFICIT'
  | 'WEEKLY_HOURS_DEFICIT_DIGEST'
  | 'REMOTE_PROGRESS_SUBMITTED'
  | 'REMOTE_PROGRESS_REVIEWED'
  | 'SCHEDULE_CHANGED'
  | 'DAILY_ABSENCE'
  | 'DAILY_ABSENCE_DIGEST';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  /** Ruta interna del panel a la que lleva el aviso. */
  linkPath: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  rows: AppNotification[];
  total: number;
  unread: number;
}
