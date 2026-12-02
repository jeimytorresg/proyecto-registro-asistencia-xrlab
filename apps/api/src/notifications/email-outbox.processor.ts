import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';
import { MailService } from '../mail/mail.service';
import {
  type ClaimedEmail,
  claimDueEmails,
  countEmailsUsedToday,
  markEmailRetry,
  markEmailSent,
  markEmailSkipped,
  skipStaleEmailsWithoutProvider,
} from './email-outbox.repository';
import type { EmailDeliverySummary } from './notifications.types';

export const NO_PROVIDER_REASON = 'RESEND_API_KEY no configurada';
/** Correos que se toman por vuelta: pocos, para que un corte de la función deje poco en `SENDING`. */
export const EMAIL_CHUNK = 10;
/**
 * Tiempo máximo enviando en una corrida del job. La función de Vercel muere a los 60 s y cada correo puede tardar
 * hasta 10 s (`MAIL_TIMEOUT_MS`): se deja margen para el resto del job y para cerrar la corrida.
 */
export const EMAIL_SEND_BUDGET_MS = 35_000;

const EMPTY_SUMMARY: EmailDeliverySummary = {
  sent: 0,
  retried: 0,
  failed: 0,
  skipped: 0,
  deferredByDailyLimit: false,
};

type Outcome = 'sent' | 'skipped' | 'retried' | 'failed';

/**
 * Envía los correos de la cola. Cada envío va fuera de transacción y de a uno: con un pool de 2 conexiones
 * no se puede retener una mientras se espera la respuesta HTTP de Resend.
 */
@Injectable()
export class EmailOutboxProcessor {
  private readonly logger = new Logger(EmailOutboxProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly mail: MailService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * Envía los pendientes que ya tocan, en tandas, hasta vaciar la cola, llegar al tope diario o agotar el tiempo
   * (lo llama el job diario).
   */
  processDue(budgetMs = EMAIL_SEND_BUDGET_MS, now: () => number = Date.now): Promise<EmailDeliverySummary> {
    return this.deliver(null, now() + budgetMs, now);
  }

  /**
   * Intenta enviar ya los correos recién encolados. Nunca lanza: si falla, los correos quedan `PENDING`
   * y el job diario los reintenta. Llamarlo después del COMMIT de la transacción que los encoló.
   */
  async trySendNow(ids: readonly string[]): Promise<void> {
    if (ids.length === 0 || !this.mail.isConfigured()) {
      return;
    }

    try {
      await this.deliver(ids, Number.POSITIVE_INFINITY, Date.now);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error desconocido';
      this.logger.warn(`No se pudieron enviar ${ids.length} correos ahora; quedan en la cola. ${message}`);
    }
  }

  private async deliver(
    ids: readonly string[] | null,
    deadline: number,
    now: () => number,
  ): Promise<EmailDeliverySummary> {
    if (!this.mail.isConfigured()) {
      // Sin proveedor los avisos del panel siguen llegando. Los correos recientes esperan por si se configura
      // Resend; los viejos ya no tienen sentido y se descartan.
      const skipped = await skipStaleEmailsWithoutProvider(this.db, NO_PROVIDER_REASON);

      return { ...EMPTY_SUMMARY, skipped };
    }

    const dailyLimit = this.config.get('MAIL_DAILY_LIMIT', { infer: true });
    const timeZone = this.config.get('APP_TIMEZONE', { infer: true });
    const summary = { ...EMPTY_SUMMARY };

    while (now() < deadline) {
      const available = dailyLimit - (await countEmailsUsedToday(this.db, timeZone));
      const take = Math.min(EMAIL_CHUNK, available);

      if (take <= 0) {
        summary.deferredByDailyLimit = available <= 0;
        break;
      }

      const claimed = await claimDueEmails(this.db, take, ids);

      for (const email of claimed) {
        summary[await this.sendOne(email)]++;
      }

      if (claimed.length < take) {
        break;
      }
    }

    return summary;
  }

  private async sendOne(email: ClaimedEmail): Promise<Outcome> {
    let result: Awaited<ReturnType<MailService['send']>>;

    try {
      result = await this.mail.send({ to: email.recipientEmail, subject: email.subject, text: email.bodyText });
    } catch (error) {
      // El mensaje de MailService solo trae el código HTTP de Resend: no lleva la API key ni el texto del correo.
      const message = error instanceof Error ? error.message : 'Error desconocido al enviar el correo.';

      return this.recordOutcome(email.id, 'retried', async () =>
        (await markEmailRetry(this.db, email.id, message)) === 'FAILED' ? 'failed' : 'retried',
      );
    }

    if (result === 'SKIPPED_NO_PROVIDER') {
      return this.recordOutcome(email.id, 'skipped', async () => {
        await markEmailSkipped(this.db, email.id, NO_PROVIDER_REASON);
        return 'skipped';
      });
    }

    // El correo ya salió: si no se puede marcar, se reintenta una vez para no reenviarlo cuando se libere.
    return this.recordOutcome(email.id, 'sent', async () => {
      await markEmailSent(this.db, email.id).catch(() => markEmailSent(this.db, email.id));
      return 'sent';
    });
  }

  /**
   * Guarda el resultado de un envío. Si la base falla, el correo queda `SENDING` (el job lo devuelve a la cola
   * pasados 10 min) y la tanda sigue con los demás.
   */
  private async recordOutcome(id: string, fallback: Outcome, record: () => Promise<Outcome>): Promise<Outcome> {
    try {
      return await record();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error desconocido';
      this.logger.error(`No se pudo guardar el estado del correo ${id}: ${message}`);
      return fallback;
    }
  }
}
