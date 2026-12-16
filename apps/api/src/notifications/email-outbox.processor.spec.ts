import type { ConfigService } from '@nestjs/config';
import { fakeDb, type FakeResponse } from '../../test/fake-db';
import type { Env } from '../config/env.schema';
import type { DatabaseService } from '../database/database.service';
import type { MailService } from '../mail/mail.service';
import { EmailOutboxProcessor, EMAIL_CHUNK, NO_PROVIDER_REASON } from './email-outbox.processor';
import { EMAIL_NO_PROVIDER_GRACE_DAYS } from './email-outbox.repository';

const COUNT = /as used from email_outbox/;
const CLAIM = /set status = 'SENDING'/;
const MARK_SENT = /set status = 'SENT', sent_at/;
const MARK_RETRY = /set attempts = attempts \+ 1/;

const claimedRow = (id: string) => ({
  id,
  recipient_email: `${id}@x.test`,
  subject: 's',
  body_text: 'b',
  attempts: 0,
});
const used = (count: number): [RegExp, FakeResponse] => [COUNT, { rows: [{ used: count }] }];
const claim = (...ids: string[]): [RegExp, FakeResponse] => [CLAIM, { rows: ids.map(claimedRow) }];

function build(options: {
  configured?: boolean;
  send?: jest.Mock;
  dailyLimit?: number;
  responses?: Array<[RegExp, FakeResponse]>;
}) {
  const { db, query } = fakeDb(options.responses ?? []);
  const mail = {
    isConfigured: jest.fn().mockReturnValue(options.configured ?? true),
    send: options.send ?? jest.fn().mockResolvedValue('SENT'),
  };
  const values: Record<string, unknown> = {
    MAIL_DAILY_LIMIT: options.dailyLimit ?? 90,
    APP_TIMEZONE: 'America/Guayaquil',
  };
  const config = { get: jest.fn((key: string) => values[key]) };
  const processor = new EmailOutboxProcessor(
    db as unknown as DatabaseService,
    mail as unknown as MailService,
    config as unknown as ConfigService<Env, true>,
  );

  return { processor, query, mail };
}

const callsTo = (query: jest.Mock, pattern: RegExp) => query.mock.calls.filter(([sql]) => pattern.test(String(sql)));

describe('EmailOutboxProcessor', () => {
  it('sin proveedor descarta solo los pendientes viejos y no envía', async () => {
    const { processor, query, mail } = build({
      configured: false,
      responses: [[/set status = 'SKIPPED', last_error = \$1/, { rows: [], rowCount: 3 }]],
    });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ skipped: 3, sent: 0 }));
    expect(mail.send).not.toHaveBeenCalled();
    expect(query.mock.calls[0]?.[1]).toEqual([NO_PROVIDER_REASON, EMAIL_NO_PROVIDER_GRACE_DAYS]);
  });

  it('no envía nada si ya se llegó al tope diario', async () => {
    const { processor, query } = build({ dailyLimit: 90, responses: [used(90)] });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ deferredByDailyLimit: true }));
    expect(callsTo(query, CLAIM)).toHaveLength(0);
  });

  it('envía lo que queda del tope y avisa que el resto queda para mañana', async () => {
    const { processor, query, mail } = build({
      dailyLimit: 90,
      responses: [used(88), claim('e-1', 'e-2'), used(90)],
    });

    const summary = await processor.processDue();

    expect(summary).toEqual({ sent: 2, retried: 0, failed: 0, skipped: 0, deferredByDailyLimit: true });
    expect(callsTo(query, CLAIM)[0]?.[1]).toEqual([2, null]);
    expect(mail.send).toHaveBeenCalledWith({ to: 'e-1@x.test', subject: 's', text: 'b' });
    expect(callsTo(query, MARK_SENT)).toHaveLength(2);
  });

  it('vacía la cola en tandas hasta que no quedan pendientes', async () => {
    const first = Array.from({ length: EMAIL_CHUNK }, (_, index) => `a-${index}`);
    const { processor, query } = build({ responses: [claim(...first), claim('b-1', 'b-2', 'b-3')] });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ sent: EMAIL_CHUNK + 3 }));
    expect(callsTo(query, CLAIM).map((call) => call[1])).toEqual([
      [EMAIL_CHUNK, null],
      [EMAIL_CHUNK, null],
    ]);
  });

  it('deja de tomar correos cuando se acaba el tiempo', async () => {
    const first = Array.from({ length: EMAIL_CHUNK }, (_, index) => `a-${index}`);
    const clock = jest.fn().mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(5_000);
    const { processor, query } = build({ responses: [claim(...first), claim('b-1')] });

    await expect(processor.processDue(1_000, clock)).resolves.toEqual(expect.objectContaining({ sent: EMAIL_CHUNK }));
    expect(callsTo(query, CLAIM)).toHaveLength(1);
  });

  it('cuenta reintentos y fallas definitivas', async () => {
    const send = jest.fn().mockRejectedValue(new Error('Resend respondió 500 al enviar el correo.'));
    const { processor } = build({
      send,
      responses: [
        claim('e-1', 'e-2'),
        [MARK_RETRY, { rows: [{ status: 'PENDING' }] }],
        [MARK_RETRY, { rows: [{ status: 'FAILED' }] }],
      ],
    });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ retried: 1, failed: 1 }));
  });

  it('si no puede guardar el estado de un correo, sigue con los demás', async () => {
    const send = jest.fn().mockRejectedValueOnce(new Error('Resend respondió 500')).mockResolvedValue('SENT');
    const { processor, mail } = build({
      send,
      responses: [claim('e-1', 'e-2'), [MARK_RETRY, new Error('base caída')]],
    });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ retried: 1, sent: 1 }));
    expect(mail.send).toHaveBeenCalledTimes(2);
  });

  it('si el correo salió pero no se pudo marcar, reintenta el marcado y no lo cuenta como fallido', async () => {
    const { processor, query } = build({
      responses: [claim('e-1'), [MARK_SENT, new Error('timeout')], [MARK_SENT, { rows: [], rowCount: 1 }]],
    });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ sent: 1, retried: 0 }));
    expect(callsTo(query, MARK_SENT)).toHaveLength(2);
    expect(callsTo(query, MARK_RETRY)).toHaveLength(0);
  });

  it('marca omitido si el proveedor desaparece a mitad de corrida', async () => {
    const { processor } = build({
      send: jest.fn().mockResolvedValue('SKIPPED_NO_PROVIDER'),
      responses: [claim('e-1')],
    });

    await expect(processor.processDue()).resolves.toEqual(expect.objectContaining({ skipped: 1 }));
  });

  it('trySendNow solo toma los correos indicados y nunca lanza', async () => {
    const { processor, query } = build({ responses: [[CLAIM, new Error('conexión perdida')]] });

    await expect(processor.trySendNow(['e-1', 'e-2'])).resolves.toBeUndefined();
    expect(callsTo(query, CLAIM)[0]?.[1]).toEqual([EMAIL_CHUNK, ['e-1', 'e-2']]);
  });

  it('trySendNow sin ids o sin proveedor no hace nada', async () => {
    const { processor, query } = build({});
    const { processor: withoutProvider, query: queryWithoutProvider } = build({ configured: false });

    await processor.trySendNow([]);
    await withoutProvider.trySendNow(['e-1']);

    expect(query).not.toHaveBeenCalled();
    expect(queryWithoutProvider).not.toHaveBeenCalled();
  });
});
