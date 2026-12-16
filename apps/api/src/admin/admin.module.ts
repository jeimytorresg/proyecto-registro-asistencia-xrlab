import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AccountsService } from './accounts.service';
import { AdminAccessService } from './admin-access.service';
import { AdminAttendanceService } from './admin-attendance.service';
import { AdminController } from './admin.controller';
import { AttendanceExportService } from './attendance-export.service';
import { AuditLogsService } from './audit-logs.service';
import { CatalogsService } from './catalogs.service';
import { KiosksAdminService } from './kiosks-admin.service';
import { ManualRecordsService } from './manual-records.service';
import { PeriodsService } from './periods.service';
import { StudentsService } from './students.service';
import { TeachersService } from './teachers.service';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [AdminController],
  providers: [
    AccountsService,
    AdminAccessService,
    AdminAttendanceService,
    AttendanceExportService,
    AuditLogsService,
    CatalogsService,
    KiosksAdminService,
    ManualRecordsService,
    PeriodsService,
    StudentsService,
    TeachersService,
  ],
  exports: [AdminAccessService],
})
export class AdminModule {}
