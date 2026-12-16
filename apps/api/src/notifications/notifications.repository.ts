import type { NotificationPage, NotificationType, NotificationView, Queryable } from './notifications.types';

export interface NewNotification {
  recipientUserId: string;
  type: NotificationType;
  title: string;
  body: string;
  linkPath: string | null;
  entityType: string | null;
  entityId: string | null;
  dedupeKey: string;
}

export interface NotificationListFilters {
  unreadOnly: boolean;
  limit: number;
  offset: number;
}

interface NotificationRow {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  link_path: string | null;
  entity_type: string | null;
  entity_id: string | null;
  read_at: Date | null;
  created_at: Date;
}

/** Inserta varios avisos en una sola consulta; los repetidos (misma persona y `dedupe_key`) se ignoran. */
export async function insertNotifications(db: Queryable, rows: readonly NewNotification[]): Promise<number> {
  if (rows.length === 0) {
    return 0;
  }

  const result = await db.query<{ id: string }>(
    `insert into notifications
       (recipient_user_id, type, title, body, link_path, entity_type, entity_id, dedupe_key)
     select * from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::uuid[], $8::text[])
     on conflict (recipient_user_id, dedupe_key) do nothing
     returning id`,
    [
      rows.map((row) => row.recipientUserId),
      rows.map((row) => row.type),
      rows.map((row) => row.title),
      rows.map((row) => row.body),
      rows.map((row) => row.linkPath),
      rows.map((row) => row.entityType),
      rows.map((row) => row.entityId),
      rows.map((row) => row.dedupeKey),
    ],
  );

  return result.rowCount ?? result.rows.length;
}

export async function listNotifications(
  db: Queryable,
  userId: string,
  filters: NotificationListFilters,
): Promise<NotificationPage> {
  const unreadFilter = filters.unreadOnly ? 'and read_at is null' : '';
  const counts = await db.query<{ total: number; unread: number }>(
    `select count(*) filter (where true ${unreadFilter})::int as total,
            count(*) filter (where read_at is null)::int as unread
     from notifications where recipient_user_id = $1`,
    [userId],
  );
  const page = await db.query<NotificationRow>(
    `select id, type, title, body, link_path, entity_type, entity_id, read_at, created_at
     from notifications
     where recipient_user_id = $1 ${unreadFilter}
     order by created_at desc, id desc
     limit $2 offset $3`,
    [userId, filters.limit, filters.offset],
  );

  return {
    rows: page.rows.map(toView),
    total: counts.rows[0]?.total ?? 0,
    unread: counts.rows[0]?.unread ?? 0,
  };
}

export async function countUnread(db: Queryable, userId: string): Promise<number> {
  const result = await db.query<{ unread: number }>(
    `select count(*)::int as unread from notifications where recipient_user_id = $1 and read_at is null`,
    [userId],
  );

  return result.rows[0]?.unread ?? 0;
}

/** Marca un aviso como leído; `null` si no existe o es de otra persona. */
export async function markNotificationRead(
  db: Queryable,
  userId: string,
  id: string,
): Promise<{ id: string; readAt: string } | null> {
  const result = await db.query<{ id: string; read_at: Date }>(
    `update notifications set read_at = coalesce(read_at, now())
     where id = $1 and recipient_user_id = $2
     returning id, read_at`,
    [id, userId],
  );
  const row = result.rows[0];

  return row ? { id: row.id, readAt: row.read_at.toISOString() } : null;
}

export async function markAllNotificationsRead(db: Queryable, userId: string): Promise<number> {
  const result = await db.query(
    `update notifications set read_at = now() where recipient_user_id = $1 and read_at is null`,
    [userId],
  );

  return result.rowCount ?? 0;
}

/** Borra los avisos ya leídos hace más de `days` días (limpieza del job diario). */
export async function purgeReadNotifications(db: Queryable, days: number): Promise<number> {
  const result = await db.query(
    `delete from notifications where read_at is not null and read_at < now() - make_interval(days => $1)`,
    [days],
  );

  return result.rowCount ?? 0;
}

function toView(row: NotificationRow): NotificationView {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    linkPath: row.link_path,
    entityType: row.entity_type,
    entityId: row.entity_id,
    readAt: row.read_at ? row.read_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}
