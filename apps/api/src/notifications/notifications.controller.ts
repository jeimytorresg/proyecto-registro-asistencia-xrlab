import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Auth, CurrentUser } from '../auth/auth.decorators';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import { type NotificationListQuery, notificationListQuerySchema } from './notifications.schemas';
import { NotificationsService } from './notifications.service';
import type { NotificationPage } from './notifications.types';

/** Avisos del panel de la persona con sesión (cualquier rol). Todo se filtra por su perfil. */
@Controller('notifications')
@Auth()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @Query(new ZodBodyPipe(notificationListQuerySchema))
    query: NotificationListQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotificationPage> {
    return this.notifications.list(user.profile.id, query);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() user: AuthenticatedUser): Promise<{ unread: number }> {
    return this.notifications.unreadCount(user.profile.id);
  }

  @Post('read-all')
  @HttpCode(200)
  markAllRead(@CurrentUser() user: AuthenticatedUser): Promise<{ updated: number }> {
    return this.notifications.markAllRead(user.profile.id);
  }

  @Post(':id/read')
  @HttpCode(200)
  markRead(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ id: string; readAt: string }> {
    return this.notifications.markRead(user.profile.id, id);
  }
}
