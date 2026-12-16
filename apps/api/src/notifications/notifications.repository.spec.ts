import { fakeDb } from '../../test/fake-db';
import {
  countUnread,
  insertNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NewNotification,
  purgeReadNotifications,
} from './notifications.repository';

const created = new Date('2026-12-02T15:00:00.000Z');

const row: NewNotification = {
  recipientUserId: 'u-1',
  type: 'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
  title: 'Entrada fuera de horario',
  body: 'Ana entró a las 08:40',
  linkPath: '/admin/attendance',
  entityType: 'attendance_session',
  entityId: 's-1',
  dedupeKey: 'obs:s-1',
};

describe('notifications.repository', () => {
  it('no consulta la base si no hay avisos que insertar', async () => {
    const { db, query } = fakeDb();

    await expect(insertNotifications(db, [])).resolves.toBe(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('inserta en lote con unnest e ignora los repetidos', async () => {
    const { db, query } = fakeDb([[/insert into notifications/, { rows: [{ id: 'n-1' }], rowCount: 1 }]]);

    await expect(insertNotifications(db, [row, { ...row, recipientUserId: 'u-2' }])).resolves.toBe(1);

    const [sql, params] = query.mock.calls[0] as [string, unknown[][]];
    expect(sql).toMatch(/unnest/);
    expect(sql).toMatch(/on conflict \(recipient_user_id, dedupe_key\) do nothing/);
    expect(params[0]).toEqual(['u-1', 'u-2']);
    expect(params[7]).toEqual(['obs:s-1', 'obs:s-1']);
  });

  it('lista los avisos de la persona con totales', async () => {
    const { db, query } = fakeDb([
      [/count\(\*\) filter/, { rows: [{ total: 3, unread: 1 }] }],
      [
        /select id, type/,
        {
          rows: [
            {
              id: 'n-1',
              type: 'WEEKLY_HOURS_DEFICIT',
              title: 't',
              body: 'b',
              link_path: null,
              entity_type: null,
              entity_id: null,
              read_at: null,
              created_at: created,
            },
          ],
        },
      ],
    ]);

    const page = await listNotifications(db, 'u-1', {
      unreadOnly: false,
      limit: 20,
      offset: 0,
    });

    expect(page).toEqual({
      total: 3,
      unread: 1,
      rows: [
        expect.objectContaining({
          id: 'n-1',
          readAt: null,
          createdAt: created.toISOString(),
        }),
      ],
    });
    expect(query.mock.calls[1]?.[1]).toEqual(['u-1', 20, 0]);
    expect(query.mock.calls[1]?.[0]).not.toMatch(/read_at is null/);
  });

  it('filtra solo los no leídos cuando se pide', async () => {
    const { db, query } = fakeDb();

    const page = await listNotifications(db, 'u-1', {
      unreadOnly: true,
      limit: 5,
      offset: 10,
    });

    expect(page).toEqual({ rows: [], total: 0, unread: 0 });
    expect(query.mock.calls[1]?.[0]).toMatch(/and read_at is null/);
  });

  it('cuenta los no leídos', async () => {
    const { db } = fakeDb([[/count\(\*\)::int as unread/, { rows: [{ unread: 4 }] }]]);

    await expect(countUnread(db, 'u-1')).resolves.toBe(4);
    await expect(countUnread(fakeDb().db, 'u-1')).resolves.toBe(0);
  });

  it('marca un aviso como leído solo si es de la persona', async () => {
    const { db, query } = fakeDb([
      [/update notifications set read_at = coalesce/, { rows: [{ id: 'n-1', read_at: created }] }],
    ]);

    await expect(markNotificationRead(db, 'u-1', 'n-1')).resolves.toEqual({
      id: 'n-1',
      readAt: created.toISOString(),
    });
    expect(query.mock.calls[0]?.[1]).toEqual(['n-1', 'u-1']);
    await expect(markNotificationRead(fakeDb().db, 'u-1', 'n-2')).resolves.toBeNull();
  });

  it('marca todo como leído y limpia los leídos viejos', async () => {
    const { db, query } = fakeDb([
      [/update notifications set read_at = now\(\)/, { rows: [], rowCount: 3 }],
      [/delete from notifications/, { rows: [], rowCount: 7 }],
    ]);

    await expect(markAllNotificationsRead(db, 'u-1')).resolves.toBe(3);
    await expect(purgeReadNotifications(db, 180)).resolves.toBe(7);
    expect(query.mock.calls[1]?.[1]).toEqual([180]);
  });
});
