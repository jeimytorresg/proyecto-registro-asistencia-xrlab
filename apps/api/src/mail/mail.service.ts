import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const MAIL_TIMEOUT_MS = 10_000;

export type MailSendResult = 'SENT' | 'SKIPPED_NO_PROVIDER';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Envío de correo por la API HTTP de Resend (no SMTP: Render puede bloquear esos puertos en el plan gratis). */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Hay proveedor de correo configurado (sin él, `send` no envía nada). */
  isConfigured(): boolean {
    return Boolean(this.config.get('RESEND_API_KEY', { infer: true }));
  }

  async send(message: MailMessage): Promise<MailSendResult> {
    const apiKey = this.config.get('RESEND_API_KEY', { infer: true });

    if (!apiKey) {
      this.logUnsent(message);
      return 'SKIPPED_NO_PROVIDER';
    }

    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.config.get('MAIL_FROM', { infer: true }),
        to: [message.to],
        // El asunto puede llevar nombres escritos por personas: sin saltos de línea.
        subject: message.subject.replace(/[\r\n]+/g, ' ').trim(),
        text: message.text,
      }),
      signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Resend respondió ${response.status} al enviar el correo.`);
    }

    return 'SENT';
  }

  /**
   * Sin proveedor configurado no se envía nada. En desarrollo se muestra el correo para poder seguir el enlace;
   * en producción no, porque el texto lleva un token de un solo uso y los logs de la plataforma no son privados.
   */
  private logUnsent(message: MailMessage): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'production') {
      this.logger.warn('Correo no enviado: RESEND_API_KEY no está configurada.');
      return;
    }

    this.logger.warn(`RESEND_API_KEY no configurada. Correo para ${message.to}:\n${message.text}`);
  }
}
