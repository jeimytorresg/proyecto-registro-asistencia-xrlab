import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceErrorsModule } from '../device-errors/device-errors.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AbsenceNoticesService } from './absence-notices.service';
import { CronSecretGuard } from './cron-secret.guard';
import { DailyJobService } from './daily-job.service';
import { JobsAdminController, JobsController } from './jobs.controller';

@Module({
  imports: [AuthModule, NotificationsModule, DeviceErrorsModule],
  controllers: [JobsController, JobsAdminController],
  providers: [DailyJobService, AbsenceNoticesService, CronSecretGuard],
  exports: [DailyJobService],
})
export class JobsModule {}
