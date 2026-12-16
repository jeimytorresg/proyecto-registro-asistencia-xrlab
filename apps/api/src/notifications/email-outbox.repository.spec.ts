import { fakeDb } from '../../test/fake-db';
import {
  claimDueEmails,
  countEmailsUsedToday,
  EMAIL_MAX_ATTEMPTS,
  EMAIL_NO_PROVIDER_GRACE_DAYS,
  EMAIL_STALE_MINUTES,
  enqueueEmails,
  markEmailRetry,
  markEmailSent,
  markEmailSkipped,
  purgeFinishedEmails,
  releaseStaleEmails,
  skipStaleEmailsWithoutProvider,
} from './email-outbox.repository';

describe('email-outbox.repository', () => {
  it('no consulta la base si no hay correos que encolar', async () => {
    const { db, query } = fakeDb();

    await expect(enqueueEmails(db, [])).resolves.toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('encola en lote ignorando dedupe_key repetidas', async () => {
    const { db, query } = fakeDb([[/insert into email_outbox/, { rows: [{ id: 'e-1' }] }]]);

    const ids = await enqueueEmails(db, [
      {
        recipientEmail: 'ana@x.test',
        subject: 's',
        bodyText: 'b',
        template: 't',
        dedupeKey: 'k:ana@x.test',
      },
    ]);

    expect(ids).toEqual(['e-1']);
    expect(query.mock.calls[0]?.[0]).toMatch(/on conflict \(dedupe_key\) do nothing/);
  });

  it('toma correos pendientes con skip locked, opcionalmente solo algunos ids', async () => {
    const { db, query } = fakeDb([
      [
        /update email_outbox set status = 'SENDING'/,
        {
          rows: [
            {
              id: 'e-1',
              recipient_email: 'a@x.test',
              subject: 's',
              body_text: 'b',
              attempts: 1,
            },
          ],
        },
      ],
    ]);

    const claimed = await claimDueEmails(db, 5, ['e-1']);

    expect(claimed).toEqual([
      {
        id: 'e-1',
        recipientEmail: 'a@x.test',
        subject: 's',
        bodyText: 'b',
        attempts: 1,
      },
    ]);
    expect(query.mock.calls[0]?.[0]).toMatch(/for update skip locked/);
    expect(query.mock.calls[0]?.[1]).toEqual([5, ['e-1']]);
  });

  it('registra envío y omisión', async () => {
    const { db, query } = fakeDb();

    await markEmailSent(db, 'e-1');
    await markEmailSkipped(db, 'e-2', 'x'.repeat(600));

    expect(query.mock.calls[0]?.[0]).toMatch(/status = 'SENT'/);
    // Solo cambia el correo si sigue tomado por esta corrida (no pisa a otra que lo volvió a tomar).
    expect(query.mock.calls[0]?.[0]).toMatch(/and status = 'SENDING'/);
    expect(query.mock.calls[1]?.[0]).toMatch(/and status = 'SENDING'/);
    expect((query.mock.calls[1]?.[1] as string[])[1]).toHaveLength(500);
  });

  it('reintenta con espera creciente y devuelve el estado en que quedó', async () => {
    const { db, query } = fakeDb([[/set attempts = attempts \+ 1/, { rows: [{ status: 'FAILED' }] }]]);

    await expect(markEmailRetry(db, 'e-1', 'Resend respondió 500')).resolves.toBe('FAILED');
    expect(query.mock.calls[0]?.[0]).toMatch(/when 0 then 15 when 1 then 60 else 360/);
    expect(query.mock.calls[0]?.[1]).toEqual(['e-1', 'Resend respondió 500', EMAIL_MAX_ATTEMPTS]);
    expect(query.mock.calls[0]?.[0]).toMatch(/and status = 'SENDING'/);
    await expect(markEmailRetry(fakeDb().db, 'e-1', 'x')).resolves.toBe('PENDING');
  });

  it('sin proveedor descarta solo los pendientes viejos y libera los colgados', async () => {
    const { db, query } = fakeDb([
      [/set status = 'SKIPPED', last_error = \$1/, { rows: [], rowCount: 2 }],
      [/status = 'SENDING' and claimed_at/, { rows: [], rowCount: 1 }],
    ]);

    await expect(skipStaleEmailsWithoutProvider(db, 'sin proveedor')).resolves.toBe(2);
    await expect(releaseStaleEmails(db)).resolves.toBe(1);
    expect(query.mock.calls[0]?.[1]).toEqual(['sin proveedor', EMAIL_NO_PROVIDER_GRACE_DAYS]);
    expect(query.mock.calls[1]?.[1]).toEqual([EMAIL_STALE_MINUTES]);
  });

  it('cuenta para el tope los enviados hoy (zona horaria de la app) y los que están saliendo', async () => {
    const { db, query } = fakeDb([[/as used from email_outbox/, { rows: [{ used: 12 }] }]]);

    await expect(countEmailsUsedToday(db, 'America/Guayaquil')).resolves.toBe(12);
    expect(query.mock.calls[0]?.[0]).toMatch(/status = 'SENDING'/);
    expect(query.mock.calls[0]?.[1]).toEqual(['America/Guayaquil']);
    await expect(countEmailsUsedToday(fakeDb().db, 'UTC')).resolves.toBe(0);
  });

  it('borra los correos ya resueltos más viejos que la retención', async () => {
    const { db, query } = fakeDb([[/delete from email_outbox/, { rows: [], rowCount: 5 }]]);

    await expect(purgeFinishedEmails(db, 90)).resolves.toBe(5);
    expect(query.mock.calls[0]?.[0]).toMatch(/'SENT', 'SKIPPED', 'FAILED'/);
    expect(query.mock.calls[0]?.[1]).toEqual([90]);
    await expect(purgeFinishedEmails(fakeDb().db, 90)).resolves.toBe(0);
  });
});
