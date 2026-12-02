import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Auth } from '../auth/auth.decorators';
import { CronSecretGuard } from './cron-secret.guard';
import { type DailyJobResult, DailyJobService } from './daily-job.service';
import type { JobRunView } from './job-runs.repository';

/** Entrada de Vercel Cron: GET con `Authorization: Bearer <CRON_SECRET>` (ver `crons` en vercel.json). */
@Controller('jobs')
@SkipThrottle()
export class JobsController {
  constructor(private readonly dailyJob: DailyJobService) {}

  @Get('daily')
  @UseGuards(CronSecretGuard)
  runDaily(): Promise<DailyJobResult> {
    return this.dailyJob.run('CRON');
  }
}

/** El admin puede correr el job a mano (para reprocesar o probar) y ver las últimas corridas. */
@Controller('admin/jobs')
@Auth('ADMIN')
export class JobsAdminController {
  constructor(private readonly dailyJob: DailyJobService) {}

  @Post('daily')
  @HttpCode(200)
  runDaily(): Promise<DailyJobResult> {
    return this.dailyJob.run('ADMIN');
  }

  @Get('last-runs')
  lastRuns(): Promise<JobRunView[]> {
    return this.dailyJob.lastRuns();
  }
}
