import { fakeDb } from '../../test/fake-db';
import { finishJobRun, JOB_STALE_MINUTES, listJobRuns, startJobRun } from './job-runs.repository';

const uniqueViolation = Object.assign(new Error('duplicate key'), {
  code: '23505',
});

describe('job-runs.repository', () => {
  it('registra el inicio y devuelve el id de la corrida', async () => {
    const { db, query } = fakeDb([[/insert into job_runs/, { rows: [{ id: 'run-1' }] }]]);

    await expect(startJobRun(db, 'daily', 'CRON')).resolves.toBe('run-1');
    expect(query.mock.calls[0]?.[1]).toEqual(['daily', 'CRON']);
  });

  it('si otra corrida está en curso y es reciente, responde null', async () => {
    const { db } = fakeDb([
      [/insert into job_runs/, uniqueViolation],
      [/set status = 'FAILED'/, { rows: [], rowCount: 0 }],
    ]);

    await expect(startJobRun(db, 'daily', 'ADMIN')).resolves.toBeNull();
  });

  it('si la corrida en curso quedó colgada, la cierra como fallida y vuelve a intentar', async () => {
    const { db, query } = fakeDb([
      [/insert into job_runs/, uniqueViolation],
      [/insert into job_runs/, { rows: [{ id: 'run-2' }] }],
      [/set status = 'FAILED'/, { rows: [], rowCount: 1 }],
    ]);

    await expect(startJobRun(db, 'daily', 'CRON')).resolves.toBe('run-2');
    expect(query.mock.calls[1]?.[1]).toEqual(['daily', JOB_STALE_MINUTES, expect.any(String)]);
  });

  it('propaga errores que no son del candado', async () => {
    const { db } = fakeDb([[/insert into job_runs/, new Error('sin conexión')]]);

    await expect(startJobRun(db, 'daily', 'CRON')).rejects.toThrow('sin conexión');
  });

  it('cierra la corrida con su resumen y recorta el error', async () => {
    const { db, query } = fakeDb();

    await finishJobRun(db, 'run-1', 'FAILED', { cleanup: { ok: false } }, 'e'.repeat(1200));

    const params = query.mock.calls[0]?.[1] as unknown[];
    expect(params[2]).toBe('{"cleanup":{"ok":false}}');
    expect((params[3] as string).length).toBe(1000);
  });

  it('lista las últimas corridas', async () => {
    const started = new Date('2026-12-02T06:00:00.000Z');
    const { db } = fakeDb([
      [
        /from job_runs where job_name/,
        {
          rows: [
            {
              id: 'run-1',
              job_name: 'daily',
              trigger: 'CRON',
              status: 'SUCCEEDED',
              started_at: started,
              finished_at: null,
              summary: null,
              error: null,
            },
          ],
        },
      ],
    ]);

    await expect(listJobRuns(db, 'daily', 10)).resolves.toEqual([
      expect.objectContaining({
        id: 'run-1',
        jobName: 'daily',
        startedAt: started.toISOString(),
        finishedAt: null,
      }),
    ]);
  });
});
