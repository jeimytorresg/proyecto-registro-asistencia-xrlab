import { Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import { DeviceErrorsService } from '../device-errors/device-errors.service';
import { EmailOutboxProcessor } from '../notifications/email-outbox.processor';
import { purgeFinishedEmails, releaseStaleEmails } from '../notifications/email-outbox.repository';
import { purgeReadNotifications } from '../notifications/notifications.repository';
import { AbsenceNoticesService } from './absence-notices.service';
import { finishJobRun, type JobRunView, type JobTrigger, listJobRuns, startJobRun } from './job-runs.repository';

export const DAILY_JOB = 'daily';
/** Avisos ya leídos que se conservan antes de borrarlos. */
export const READ_NOTIFICATIONS_RETENTION_DAYS = 180;
/** Correos ya resueltos que se conservan (para revisar entregas) antes de borrarlos. */
export const FINISHED_EMAILS_RETENTION_DAYS = 90;
/** Lo que queda en el resumen cuando un paso falla: el detalle (puede traer datos de la base) va solo al log. */
export const STEP_FAILED_MESSAGE = 'El paso falló; el detalle está en el log de la API.';
const LAST_RUNS_LIMIT = 10;

export type StepResult = { ok: true } & Record<string, unknown>;
export type StepSummary = StepResult | { ok: false; error: string };

export interface DailyJobResult {
  jobRunId: string;
  status: 'SUCCEEDED' | 'FAILED';
  summary: Record<string, StepSummary>;
}

interface JobStep {
  name: string;
  run(): Promise<Record<string, unknown>>;
}

/**
 * Job diario (Vercel Cron a la 01:00 de Guayaquil, o a mano desde el panel). Cada paso va por separado:
 * si uno falla, los demás siguen y el error queda en el resumen de la corrida.
 */
@Injectable()
export class DailyJobService {
  private readonly logger = new Logger(DailyJobService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly outbox: EmailOutboxProcessor,
    private readonly deviceErrors: DeviceErrorsService,
    private readonly absences: AbsenceNoticesService,
  ) {}

  async run(trigger: JobTrigger): Promise<DailyJobResult> {
    const jobRunId = await startJobRun(this.db, DAILY_JOB, trigger);

    if (!jobRunId) {
      throw new ApiError(409, 'JOB_ALREADY_RUNNING', 'El job diario ya está en curso. Intente en unos minutos.');
    }

    const summary: Record<string, StepSummary> = {};
    const failed: string[] = [];

    for (const step of this.steps()) {
      try {
        summary[step.name] = { ok: true, ...(await step.run()) };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Error desconocido.';
        this.logger.error(`Falló el paso ${step.name} del job diario: ${message}`);
        summary[step.name] = { ok: false, error: STEP_FAILED_MESSAGE };
        failed.push(step.name);
      }
    }

    const status = failed.length === 0 ? 'SUCCEEDED' : 'FAILED';
    await this.finish(jobRunId, status, summary, failed);

    return { jobRunId, status, summary };
  }

  /** Cierra la corrida. Si la base falla, queda `RUNNING` y la próxima la da por colgada a los 15 minutos. */
  private async finish(
    jobRunId: string,
    status: DailyJobResult['status'],
    summary: Record<string, StepSummary>,
    failed: readonly string[],
  ): Promise<void> {
    try {
      await finishJobRun(
        this.db,
        jobRunId,
        status,
        summary,
        failed.length > 0 ? `Pasos con error: ${failed.join(', ')}` : null,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error desconocido';
      this.logger.error(`No se pudo cerrar la corrida ${jobRunId} del job diario: ${message}`);
    }
  }

  lastRuns(): Promise<JobRunView[]> {
    return listJobRuns(this.db, DAILY_JOB, LAST_RUNS_LIMIT);
  }

  /** Pasos en orden. Los avisos de inasistencia van primero para que sus correos salgan en el mismo envío. */
  private steps(): JobStep[] {
    return [
      { name: 'absenceNotices', run: () => this.absences.run() },
      { name: 'emailOutbox', run: () => this.deliverEmails() },
      { name: 'cleanup', run: () => this.cleanup() },
    ];
  }

  private async deliverEmails(): Promise<Record<string, unknown>> {
    const released = await releaseStaleEmails(this.db);
    const delivery = await this.outbox.processDue();

    return { released, ...delivery };
  }

  private async cleanup(): Promise<Record<string, unknown>> {
    const deviceErrors = await this.deviceErrors.purgeOlderThan();
    const authAttempts = await this.db.query(
      `delete from auth_attempts where window_started_at < now() - interval '1 day'`,
    );
    const notifications = await purgeReadNotifications(this.db, READ_NOTIFICATIONS_RETENTION_DAYS);
    const emails = await purgeFinishedEmails(this.db, FINISHED_EMAILS_RETENTION_DAYS);

    return {
      deviceErrorsPurged: deviceErrors,
      authAttemptsPurged: authAttempts.rowCount ?? 0,
      readNotificationsPurged: notifications,
      finishedEmailsPurged: emails,
    };
  }
}
