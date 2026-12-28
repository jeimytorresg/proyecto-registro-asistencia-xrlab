import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { QrModule } from '../qr/qr.module';
import { AttendanceObservationService } from './attendance-observation.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

@Module({
  imports: [AuthModule, AuditModule, NotificationsModule, QrModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceObservationService],
})
export class AttendanceModule {}
