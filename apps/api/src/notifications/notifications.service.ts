import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { EmailOutboxProcessor } from './email-outbox.processor';
import { enqueueEmails, type NewEmail } from './email-outbox.repository';
import {
  countUnread,
  insertNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NewNotification,
  type NotificationListFilters,
  listNotifications,
} from './notifications.repository';
import type { NotificationPage, NotifyInput, NotifyResult, Queryable } from './notifications.types';

const TITLE_MAX = 200;
const BODY_MAX = 2000;
const SUBJECT_MAX = 200;
const EMAIL_BODY_MAX = 20_000;
/** La clave del evento; la del correo le agrega el destinatario y debe caber en 300. */
const EVENT_KEY_MAX = 200;
const DEDUPE_MAX = 300;
const LINK_PATH = /^\/(?!\/)[A-Za-z0-9/_\-?=&.%]{0,299}$/;

/**
 * Fachada de avisos: escribe el aviso del panel y el correo en la cola dentro de la transacción del
 * llamador, así un rollback no deja avisos de algo que no pasó.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly outbox: EmailOutboxProcessor,
  ) {}

  async notify(client: Queryable, input: NotifyInput): Promise<NotifyResult> {
    const linkPath = this.safeLinkPath(input.linkPath ?? null);

    const dedupeKey = input.dedupeKey.trim();

    if (dedupeKey.length === 0 || dedupeKey.length > EVENT_KEY_MAX) {
      throw new Error(`dedupeKey de un aviso debe tener entre 1 y ${EVENT_KEY_MAX} caracteres.`);
    }

    const notifications = this.panelRows(input, linkPath, dedupeKey);
    const emails = this.emailRows(input, dedupeKey);
    const notificationsCreated = await insertNotifications(client, notifications);
    const emailIds = await enqueueEmails(client, emails);

    return { notificationsCreated, emailIds };
  }

  /**
   * Un enlace que no es ruta interna es un error de programación, pero no debe tumbar la operación que avisa
   * (p. ej. registrar una entrada): el aviso sale sin enlace y queda en el log.
   */
  private safeLinkPath(linkPath: string | null): string | null {
    if (linkPath === null || LINK_PATH.test(linkPath)) {
      return linkPath;
    }

    this.logger.warn(`Aviso con linkPath inválido; se envía sin enlace (${linkPath.slice(0, 40)}).`);
    return null;
  }

  /** Envía ya los correos encolados por `notify` (llamar después del COMMIT; nunca lanza). */
  sendNow(emailIds: readonly string[]): Promise<void> {
    return this.outbox.trySendNow(emailIds);
  }

  list(userId: string, filters: NotificationListFilters): Promise<NotificationPage> {
    return listNotifications(this.db, userId, filters);
  }

  async unreadCount(userId: string): Promise<{ unread: number }> {
    return { unread: await countUnread(this.db, userId) };
  }

  async markRead(userId: string, id: string): Promise<{ id: string; readAt: string }> {
    const updated = await markNotificationRead(this.db, userId, id);

    if (!updated) {
      throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'El aviso no existe.');
    }

    return updated;
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    return { updated: await markAllNotificationsRead(this.db, userId) };
  }

  private panelRows(input: NotifyInput, linkPath: string | null, dedupeKey: string): NewNotification[] {
    const userIds = new Set(
      input.recipients.map((recipient) => recipient.userProfileId).filter((id): id is string => Boolean(id)),
    );

    return [...userIds].map((recipientUserId) => ({
      recipientUserId,
      type: input.type,
      title: clip(input.title, TITLE_MAX),
      body: clip(input.body, BODY_MAX),
      linkPath,
      entityType: input.entity?.type ?? null,
      entityId: input.entity?.id ?? null,
      dedupeKey,
    }));
  }

  private emailRows(input: NotifyInput, dedupeKey: string): NewEmail[] {
    const email = input.email;

    if (!email) {
      return [];
    }

    const addresses = new Set(
      input.recipients
        .map((recipient) => recipient.email?.trim().toLowerCase())
        .filter((address): address is string => Boolean(address)),
    );

    return [...addresses].map((recipientEmail) => ({
      recipientEmail,
      // Sin saltos de línea: el asunto puede llevar nombres escritos por personas.
      subject: clip(email.subject.replace(/[\r\n]+/g, ' ').trim(), SUBJECT_MAX),
      bodyText: clip(email.text, EMAIL_BODY_MAX),
      template: email.template,
      dedupeKey: emailDedupeKey(dedupeKey, recipientEmail),
    }));
  }
}

function emailDedupeKey(eventKey: string, recipientEmail: string): string {
  const readable = `${eventKey}:${recipientEmail}`;

  if (readable.length <= DEDUPE_MAX) {
    return readable;
  }

  return `${eventKey}:${createHash('sha256').update(recipientEmail).digest('hex').slice(0, 32)}`;
}

function clip(text: string, max: number): string {
  const trimmed = text.trim();

  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}
