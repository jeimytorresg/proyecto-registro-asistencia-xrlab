import { StreamableFile } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { AdminController } from './admin.controller';
import type { AdminAttendanceService } from './admin-attendance.service';
import type {
  AttendanceQueryDto,
  AuditQueryDto,
  CatalogItemDto,
  ManualRecordDto,
  SaveKioskDto,
  SavePeriodDto,
  SaveStudentDto,
  SaveTeacherDto,
} from './admin.schemas';
import { EXPORT_MAX_ROWS, type AttendanceExportService } from './attendance-export.service';
import type { AuditLogsService } from './audit-logs.service';
import type { CatalogsService } from './catalogs.service';
import type { KiosksAdminService } from './kiosks-admin.service';
import type { ManualRecordsService } from './manual-records.service';
import type { PeriodsService } from './periods.service';
import type { StudentsService } from './students.service';
import type { TeachersService } from './teachers.service';

const makeUser = (role: AuthenticatedUser['role']): AuthenticatedUser =>
  ({ id: 'u-1', email: 'x@xrlab.test', role, profile: { id: 'profile-1' } }) as unknown as AuthenticatedUser;

const admin = makeUser('ADMIN');
const teacher = makeUser('TEACHER');
const adminActor = { userProfileId: 'profile-1', role: 'ADMIN', requestId: 'req-1' };
const teacherActor = { userProfileId: 'profile-1', role: 'TEACHER', requestId: 'req-1' };

function buildController() {
  const attendance = { list: jest.fn(), dashboard: jest.fn() };
  const exporter = { toExcel: jest.fn() };
  const catalogs = { list: jest.fn(), saveItem: jest.fn() };
  const students = { save: jest.fn(), deactivate: jest.fn(), resetAccess: jest.fn() };
  const teachers = { save: jest.fn(), deactivate: jest.fn(), resetAccess: jest.fn() };
  const periods = { save: jest.fn(), activate: jest.fn(), close: jest.fn() };
  const kiosks = { save: jest.fn(), deactivate: jest.fn() };
  const manualRecords = { createOrCorrect: jest.fn() };
  const auditLogs = { list: jest.fn(), voidIncompleteSessions: jest.fn() };

  const controller = new AdminController(
    attendance as unknown as AdminAttendanceService,
    exporter as unknown as AttendanceExportService,
    catalogs as unknown as CatalogsService,
    students as unknown as StudentsService,
    teachers as unknown as TeachersService,
    periods as unknown as PeriodsService,
    kiosks as unknown as KiosksAdminService,
    manualRecords as unknown as ManualRecordsService,
    auditLogs as unknown as AuditLogsService,
  );

  return { controller, attendance, exporter, catalogs, students, teachers, periods, kiosks, manualRecords, auditLogs };
}

describe('AdminController', () => {
  describe('consultas', () => {
    it('listAttendance aplica límite 100 y offset 0 por defecto', () => {
      const { controller, attendance } = buildController();
      attendance.list.mockReturnValue('rows');

      expect(controller.listAttendance({ status: 'COMPLETED' } as AttendanceQueryDto, teacher)).toBe('rows');
      expect(attendance.list).toHaveBeenCalledWith(teacher, { status: 'COMPLETED', limit: 100, offset: 0 });
    });

    it('listAttendance respeta el límite y offset recibidos', () => {
      const { controller, attendance } = buildController();

      controller.listAttendance({ limit: 20, offset: 40 } as AttendanceQueryDto, admin);

      expect(attendance.list).toHaveBeenCalledWith(admin, { limit: 20, offset: 40 });
    });

    it('dashboard y listCatalogs delegan con el usuario', () => {
      const { controller, attendance, catalogs } = buildController();
      attendance.dashboard.mockReturnValue('dash');
      catalogs.list.mockReturnValue('cats');

      expect(controller.dashboard(teacher)).toBe('dash');
      expect(controller.listCatalogs(teacher)).toBe('cats');
      expect(attendance.dashboard).toHaveBeenCalledWith(teacher);
      expect(catalogs.list).toHaveBeenCalledWith(teacher);
    });

    it('listAuditLogs aplica los valores por defecto de paginación', () => {
      const { controller, auditLogs } = buildController();

      controller.listAuditLogs({ action: 'ACCESS_RESET' } as AuditQueryDto, admin);

      expect(auditLogs.list).toHaveBeenCalledWith(admin, { action: 'ACCESS_RESET', limit: 100, offset: 0 });
    });
  });

  describe('exportAttendance', () => {
    it('devuelve un StreamableFile xlsx con cabeceras de descarga y límite por defecto de 1000', async () => {
      const { controller, exporter } = buildController();
      exporter.toExcel.mockResolvedValue(Buffer.from('xlsx'));

      const file = await controller.exportAttendance({} as AttendanceQueryDto, admin);

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        disposition: 'attachment; filename="xrlab-asistencias.xlsx"',
      });
      expect(exporter.toExcel).toHaveBeenCalledWith(admin, { limit: 1000, offset: 0 });
    });

    it('limita el tamaño pedido al máximo de filas exportables', async () => {
      const { controller, exporter } = buildController();
      exporter.toExcel.mockResolvedValue(Buffer.from('xlsx'));

      await controller.exportAttendance({ limit: EXPORT_MAX_ROWS + 5000, offset: 3 } as AttendanceQueryDto, teacher);

      expect(exporter.toExcel).toHaveBeenCalledWith(teacher, { limit: EXPORT_MAX_ROWS, offset: 3 });
    });

    it('propaga el error del exportador (sigue saliendo como JSON, no como descarga)', async () => {
      const { controller, exporter } = buildController();
      exporter.toExcel.mockRejectedValue(new Error('sin permiso'));

      await expect(controller.exportAttendance({} as AttendanceQueryDto, teacher)).rejects.toThrow('sin permiso');
    });
  });

  describe('catálogos y registros', () => {
    it('saveCareer y savePracticeType indican a la tabla si el usuario es ADMIN', () => {
      const { controller, catalogs } = buildController();
      const body = { name: 'Ingeniería' } as CatalogItemDto;

      controller.saveCareer(body, admin);
      controller.savePracticeType(body, teacher);

      expect(catalogs.saveItem).toHaveBeenNthCalledWith(1, 'careers', 'Ingeniería', true);
      expect(catalogs.saveItem).toHaveBeenNthCalledWith(2, 'practice_types', 'Ingeniería', false);
    });

    it('saveStudent construye el actor con el rol real del usuario', () => {
      const { controller, students } = buildController();
      const body = { email: 'a@x.test' } as SaveStudentDto;
      students.save.mockReturnValue('saved');

      expect(controller.saveStudent(body, teacher, 'req-1')).toBe('saved');
      expect(students.save).toHaveBeenCalledWith(teacher, body, teacherActor);

      controller.saveStudent(body, admin, 'req-1');
      expect(students.save).toHaveBeenLastCalledWith(admin, body, adminActor);
    });

    it('deactivateStudent delega con usuario, id y actor', () => {
      const { controller, students } = buildController();

      controller.deactivateStudent('st-1', teacher, 'req-1');

      expect(students.deactivate).toHaveBeenCalledWith(teacher, 'st-1', teacherActor);
    });

    it('saveManualRecord delega con usuario, cuerpo y actor', () => {
      const { controller, manualRecords } = buildController();
      const body = { studentId: 'st-1' } as unknown as ManualRecordDto;

      controller.saveManualRecord(body, teacher, 'req-1');

      expect(manualRecords.createOrCorrect).toHaveBeenCalledWith(teacher, body, teacherActor);
    });
  });

  describe('solo ADMIN', () => {
    it('saveTeacher y deactivateTeacher delegan con el actor', () => {
      const { controller, teachers } = buildController();
      const body = { institutionalEmail: 't@x.test' } as SaveTeacherDto;

      controller.saveTeacher(body, admin, 'req-1');
      controller.deactivateTeacher('t-1', admin, 'req-1');

      expect(teachers.save).toHaveBeenCalledWith(body, adminActor);
      expect(teachers.deactivate).toHaveBeenCalledWith('t-1', adminActor);
    });

    it('resetStudentAccess y resetTeacherAccess delegan con id y actor', () => {
      const { controller, students, teachers } = buildController();
      students.resetAccess.mockReturnValue('s-reset');
      teachers.resetAccess.mockReturnValue('t-reset');

      expect(controller.resetStudentAccess('st-1', admin, 'req-1')).toBe('s-reset');
      expect(controller.resetTeacherAccess('t-1', admin, 'req-1')).toBe('t-reset');
      expect(students.resetAccess).toHaveBeenCalledWith('st-1', adminActor);
      expect(teachers.resetAccess).toHaveBeenCalledWith('t-1', adminActor);
    });

    it('un usuario que no es ADMIN se mapea como TEACHER (nunca STUDENT)', () => {
      const { controller, students } = buildController();

      controller.resetStudentAccess('st-1', makeUser('STUDENT'), 'req-1');

      expect(students.resetAccess).toHaveBeenCalledWith('st-1', teacherActor);
    });

    it('savePeriod, activatePeriod y closePeriod delegan; close no recibe actor', () => {
      const { controller, periods } = buildController();
      const body = { name: '2026-I' } as SavePeriodDto;

      controller.savePeriod(body, admin, 'req-1');
      controller.activatePeriod('p-1', admin, 'req-1');
      controller.closePeriod('p-1');

      expect(periods.save).toHaveBeenCalledWith(body, adminActor);
      expect(periods.activate).toHaveBeenCalledWith('p-1', adminActor);
      expect(periods.close).toHaveBeenCalledWith('p-1');
    });

    it('saveKiosk, deactivateKiosk y voidIncompleteSessions delegan', () => {
      const { controller, kiosks, auditLogs } = buildController();
      const body = { code: 'K-1' } as SaveKioskDto;

      controller.saveKiosk(body);
      controller.deactivateKiosk('k-1');
      controller.voidIncompleteSessions(admin, 'req-1');

      expect(kiosks.save).toHaveBeenCalledWith(body);
      expect(kiosks.deactivate).toHaveBeenCalledWith('k-1');
      expect(auditLogs.voidIncompleteSessions).toHaveBeenCalledWith(adminActor);
    });
  });
});
