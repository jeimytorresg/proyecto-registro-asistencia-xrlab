import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SchedulesAdminController, StudentScheduleController } from './schedules.controller';
import { SchedulesService } from './schedules.service';

@Module({
  imports: [AuthModule, AuditModule, AdminModule, NotificationsModule],
  controllers: [StudentScheduleController, SchedulesAdminController],
  providers: [SchedulesService],
  exports: [SchedulesService],
})
export class SchedulesModule {}
