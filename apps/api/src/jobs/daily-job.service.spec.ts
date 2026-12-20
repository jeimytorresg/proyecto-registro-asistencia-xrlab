import { fakeDb, type FakeResponse } from '../../test/fake-db';
import type { DatabaseService } from '../database/database.service';
import type { DeviceErrorsService } from '../device-errors/device-errors.service';
import type { AbsenceNoticesService } from './absence-notices.service';
import type { EmailOutboxProcessor } from '../notifications/email-outbox.processor';
import {
  DailyJobService,
  FINISHED_EMAILS_RETENTION_DAYS,
  READ_NOTIFICATIONS_RETENTION_DAYS,
  STEP_FAILED_MESSAGE,
} from './daily-job.service';

const noticeSummary = { absences: 2, studentNotices: 2, teacherDigests: 1, adminDigests: 1 };

const delivery = {
  sent: 2,
  retried: 0,
  failed: 0,
  skipped: 0,
  deferredByDailyLimit: false,
};

function build(
  options: {
    responses?: Array<[RegExp, FakeResponse]>;
    processDue?: jest.Mock;
  } = {},
) {
  const { db, query } = fakeDb([
    [/insert into job_runs/, { rows: [{ id: 'run-1' }] }],
    [/status = 'SENDING' and claimed_at/, { rows: [], rowCount: 1 }],
    [/delete from auth_attempts/, { rows: [], rowCount: 4 }],
    [/delete from notifications/, { rows: [], rowCount: 6 }],
    [/delete from email_outbox/, { rows: [], rowCount: 7 }],
    ...(options.responses ?? []),
  ]);
  const outbox = {
    processDue: options.processDue ?? jest.fn().mockResolvedValue(delivery),
  };
  const deviceErrors = { purgeOlderThan: jest.fn().mockResolvedValue(3) };
  const absences = { run: jest.fn().mockResolvedValue(noticeSummary) };
  const service = new DailyJobService(
    db as unknown as DatabaseService,
    outbox as unknown as EmailOutboxProcessor,
    deviceErrors as unknown as DeviceErrorsService,
    absences as unknown as AbsenceNoticesService,
  );

  return { service, query };
}

function finishCall(query: jest.Mock): unknown[] {
  return query.mock.calls.find(([sql]) => String(sql).includes('finished_at = now(), summary'))?.[1] as unknown[];
}

describe('DailyJobService', () => {
  it('envía la cola de correos, limpia y registra la corrida como exitosa', async () => {
    const { service, query } = build();

    const result = await service.run('CRON');

    expect(result).toEqual({
      jobRunId: 'run-1',
      status: 'SUCCEEDED',
      summary: {
        absenceNotices: { ok: true, ...noticeSummary },
        emailOutbox: { ok: true, released: 1, ...delivery },
        cleanup: {
          ok: true,
          deviceErrorsPurged: 3,
          authAttemptsPurged: 4,
          readNotificationsPurged: 6,
          finishedEmailsPurged: 7,
        },
      },
    });
    expect(query.mock.calls.find(([sql]) => String(sql).includes('delete from notifications'))?.[1]).toEqual([
      READ_NOTIFICATIONS_RETENTION_DAYS,
    ]);
    expect(query.mock.calls.find(([sql]) => String(sql).includes('delete from email_outbox'))?.[1]).toEqual([
      FINISHED_EMAILS_RETENTION_DAYS,
    ]);
    expect(finishCall(query).slice(0, 2)).toEqual(['run-1', 'SUCCEEDED']);
  });

  it('si no puede cerrar la corrida, igual devuelve el resultado', async () => {
    const { service } = build({ responses: [[/finished_at = now\(\), summary/, new Error('base caída')]] });

    await expect(service.run('CRON')).resolves.toEqual(expect.objectContaining({ status: 'SUCCEEDED' }));
  });

  it('si un paso falla, los demás siguen y la corrida queda FAILED', async () => {
    const { service, query } = build({
      processDue: jest.fn().mockRejectedValue(new Error('Neon dormido')),
    });

    const result = await service.run('ADMIN');

    expect(result.status).toBe('FAILED');
    // El detalle del error (puede traer datos de la base) queda solo en el log.
    expect(result.summary['emailOutbox']).toEqual({ ok: false, error: STEP_FAILED_MESSAGE });
    expect(result.summary['cleanup']).toEqual(expect.objectContaining({ ok: true }));
    expect(finishCall(query)[3]).toBe('Pasos con error: emailOutbox');
  });

  it('responde 409 si ya hay una corrida en curso', async () => {
    // El índice único rechaza la segunda corrida y la que está en curso no es vieja (rowCount 0).
    const busy = Object.assign(new Error('duplicate'), { code: '23505' });
    const { db } = fakeDb([[/insert into job_runs/, busy]]);
    const service = new DailyJobService(
      db as unknown as DatabaseService,
      {} as EmailOutboxProcessor,
      {} as DeviceErrorsService,
      {} as AbsenceNoticesService,
    );

    await expect(service.run('CRON')).rejects.toMatchObject({
      code: 'JOB_ALREADY_RUNNING',
    });
  });

  it('lista las últimas corridas del job diario', async () => {
    const { service, query } = build();

    await expect(service.lastRuns()).resolves.toEqual([]);
    expect(query.mock.calls[0]?.[1]).toEqual(['daily', 10]);
  });
});
