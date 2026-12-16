import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { NotificationsController } from './notifications.controller';
import { notificationListQuerySchema } from './notifications.schemas';
import type { NotificationsService } from './notifications.service';

const user = { profile: { id: 'u-1' } } as AuthenticatedUser;

describe('NotificationsController', () => {
  const service = {
    list: jest.fn().mockResolvedValue({ rows: [], total: 0, unread: 0 }),
    unreadCount: jest.fn().mockResolvedValue({ unread: 0 }),
    markRead: jest.fn().mockResolvedValue({ id: 'n-1', readAt: 'x' }),
    markAllRead: jest.fn().mockResolvedValue({ updated: 1 }),
  };
  const controller = new NotificationsController(service as unknown as NotificationsService);

  it('siempre filtra por el perfil de la sesión', async () => {
    await controller.list({ unreadOnly: true, limit: 10, offset: 0 }, user);
    await controller.unreadCount(user);
    await controller.markRead('n-1', user);
    await controller.markAllRead(user);

    expect(service.list).toHaveBeenCalledWith('u-1', {
      unreadOnly: true,
      limit: 10,
      offset: 0,
    });
    expect(service.unreadCount).toHaveBeenCalledWith('u-1');
    expect(service.markRead).toHaveBeenCalledWith('u-1', 'n-1');
    expect(service.markAllRead).toHaveBeenCalledWith('u-1');
  });
});

describe('notificationListQuerySchema', () => {
  it('aplica valores por defecto y convierte los textos de la URL', () => {
    expect(notificationListQuerySchema.parse({})).toEqual({
      unreadOnly: false,
      limit: 20,
      offset: 0,
    });
    expect(
      notificationListQuerySchema.parse({
        unreadOnly: 'true',
        limit: '5',
        offset: '10',
      }),
    ).toEqual({
      unreadOnly: true,
      limit: 5,
      offset: 10,
    });
  });

  it('rechaza límites fuera de rango', () => {
    expect(notificationListQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(notificationListQuerySchema.safeParse({ unreadOnly: 'si' }).success).toBe(false);
  });
});
