import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Auth, CurrentUser } from '../auth/auth.decorators';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { RawResponse } from '../common/raw-response.decorator';
import { RequestId } from '../common/request-id.decorator';
import { ResponseMessage } from '../common/response-message.decorator';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import { AdminAttendanceService } from './admin-attendance.service';
import {
  type AttendanceQueryDto,
  attendanceQuerySchema,
  type AuditQueryDto,
  auditQuerySchema,
  type CatalogItemDto,
  catalogItemSchema,
  type ManualRecordDto,
  manualRecordSchema,
  type SaveKioskDto,
  saveKioskSchema,
  type SavePeriodDto,
  savePeriodSchema,
  type SaveStudentDto,
  saveStudentSchema,
  type SaveTeacherDto,
  saveTeacherSchema,
} from './admin.schemas';
import type { AdminActor } from './admin.types';
import { AttendanceExportService, EXPORT_MAX_ROWS } from './attendance-export.service';
import { AuditLogsService } from './audit-logs.service';
import { CatalogsService } from './catalogs.service';
import { KiosksAdminService } from './kiosks-admin.service';
import { ManualRecordsService } from './manual-records.service';
import { PeriodsService } from './periods.service';
import { StudentsService } from './students.service';
import { TeachersService } from './teachers.service';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const EXPORT_THROTTLE_LIMIT = 5;
const EXPORT_THROTTLE_TTL_MS = 60_000;
const DEFAULT_LIST_LIMIT = 100;
const DEFAULT_EXPORT_LIMIT = 1000;
const RESET_ACCESS_MESSAGE = 'Acceso restablecido. Deberá crear una contraseña en su próximo ingreso.';

/** Las rutas de este controlador exigen ADMIN o TEACHER, por lo que el rol del actor nunca es STUDENT. */
const toActor = (user: AuthenticatedUser, requestId: string): AdminActor => ({
  userProfileId: user.profile.id,
  role: user.role === 'ADMIN' ? 'ADMIN' : 'TEACHER',
  requestId,
});

const uuid = new ParseUUIDPipe();

@Controller('admin')
export class AdminController {
  constructor(
    private readonly attendance: AdminAttendanceService,
    private readonly exporter: AttendanceExportService,
    private readonly catalogs: CatalogsService,
    private readonly students: StudentsService,
    private readonly teachers: TeachersService,
    private readonly periods: PeriodsService,
    private readonly kiosks: KiosksAdminService,
    private readonly manualRecords: ManualRecordsService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  // --- Consultas (ADMIN y TEACHER) ---

  @Get('attendance')
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Registros de asistencia consultados.')
  listAttendance(@Query(new ZodBodyPipe(attendanceQuerySchema)) query: AttendanceQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.attendance.list(user, {
      ...query,
      limit: query.limit ?? DEFAULT_LIST_LIMIT,
      offset: query.offset ?? 0,
    });
  }

  @Get('attendance/export')
  @Auth('ADMIN', 'TEACHER')
  @RawResponse()
  @Throttle({ default: { limit: EXPORT_THROTTLE_LIMIT, ttl: EXPORT_THROTTLE_TTL_MS } })
  async exportAttendance(
    @Query(new ZodBodyPipe(attendanceQuerySchema)) query: AttendanceQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StreamableFile> {
    const buffer = await this.exporter.toExcel(user, {
      ...query,
      limit: Math.min(query.limit ?? DEFAULT_EXPORT_LIMIT, EXPORT_MAX_ROWS),
      offset: query.offset ?? 0,
    });

    // Las cabeceras viajan con el archivo: así un error 400/403 sigue saliendo como JSON y no como descarga.
    return new StreamableFile(buffer, { type: XLSX_MIME_TYPE, disposition: 'attachment; filename="xrlab-asistencias.xlsx"' });
  }

  @Get('dashboard')
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Dashboard consultado.')
  dashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.attendance.dashboard(user);
  }

  @Get('catalogs')
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Catálogos consultados.')
  listCatalogs(@CurrentUser() user: AuthenticatedUser) {
    return this.catalogs.list(user);
  }

  @Get('audit-logs')
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Auditoría consultada.')
  listAuditLogs(@Query(new ZodBodyPipe(auditQuerySchema)) query: AuditQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.auditLogs.list(user, { ...query, limit: query.limit ?? DEFAULT_LIST_LIMIT, offset: query.offset ?? 0 });
  }

  // --- Catálogos, estudiantes y registros manuales (ADMIN y TEACHER) ---

  @Post('careers')
  @HttpCode(200)
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Carrera guardada.')
  saveCareer(@Body(new ZodBodyPipe(catalogItemSchema)) body: CatalogItemDto, @CurrentUser() user: AuthenticatedUser) {
    return this.catalogs.saveItem('careers', body.name, user.role === 'ADMIN');
  }

  @Post('practice-types')
  @HttpCode(200)
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Tipo de práctica guardado.')
  savePracticeType(@Body(new ZodBodyPipe(catalogItemSchema)) body: CatalogItemDto, @CurrentUser() user: AuthenticatedUser) {
    return this.catalogs.saveItem('practice_types', body.name, user.role === 'ADMIN');
  }

  @Post('students')
  @HttpCode(200)
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Estudiante guardado.')
  saveStudent(
    @Body(new ZodBodyPipe(saveStudentSchema)) body: SaveStudentDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ) {
    return this.students.save(user, body, toActor(user, requestId));
  }

  @Post('students/:id/deactivate')
  @HttpCode(200)
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Estudiante desactivado.')
  deactivateStudent(@Param('id', uuid) id: string, @CurrentUser() user: AuthenticatedUser, @RequestId() requestId: string) {
    return this.students.deactivate(user, id, toActor(user, requestId));
  }

  @Post('manual-records')
  @HttpCode(200)
  @Auth('ADMIN', 'TEACHER')
  @ResponseMessage('Registro manual guardado.')
  saveManualRecord(
    @Body(new ZodBodyPipe(manualRecordSchema)) body: ManualRecordDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ) {
    return this.manualRecords.createOrCorrect(user, body, toActor(user, requestId));
  }

  // --- Solo ADMIN ---

  @Post('teachers')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Docente guardado.')
  saveTeacher(
    @Body(new ZodBodyPipe(saveTeacherSchema)) body: SaveTeacherDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ) {
    return this.teachers.save(body, toActor(user, requestId));
  }

  @Post('teachers/:id/deactivate')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Docente desactivado.')
  deactivateTeacher(@Param('id', uuid) id: string, @CurrentUser() user: AuthenticatedUser, @RequestId() requestId: string) {
    return this.teachers.deactivate(id, toActor(user, requestId));
  }

  // Restablecer acceso es solo de ADMIN: el primer ingreso pide solo el correo (ver assertCanResetAccess).
  @Post('students/:id/reset-access')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage(RESET_ACCESS_MESSAGE)
  resetStudentAccess(@Param('id', uuid) id: string, @CurrentUser() user: AuthenticatedUser, @RequestId() requestId: string) {
    return this.students.resetAccess(id, toActor(user, requestId));
  }

  @Post('teachers/:id/reset-access')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage(RESET_ACCESS_MESSAGE)
  resetTeacherAccess(@Param('id', uuid) id: string, @CurrentUser() user: AuthenticatedUser, @RequestId() requestId: string) {
    return this.teachers.resetAccess(id, toActor(user, requestId));
  }

  @Post('periods')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Periodo guardado.')
  savePeriod(
    @Body(new ZodBodyPipe(savePeriodSchema)) body: SavePeriodDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ) {
    return this.periods.save(body, toActor(user, requestId));
  }

  @Post('periods/:id/activate')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Periodo activado.')
  activatePeriod(@Param('id', uuid) id: string, @CurrentUser() user: AuthenticatedUser, @RequestId() requestId: string) {
    return this.periods.activate(id, toActor(user, requestId));
  }

  @Post('periods/:id/close')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Periodo cerrado.')
  closePeriod(@Param('id', uuid) id: string) {
    return this.periods.close(id);
  }

  @Post('kiosks')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Kiosko guardado.')
  saveKiosk(@Body(new ZodBodyPipe(saveKioskSchema)) body: SaveKioskDto) {
    return this.kiosks.save(body);
  }

  @Post('kiosks/:id/deactivate')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Kiosko desactivado.')
  deactivateKiosk(@Param('id', uuid) id: string) {
    return this.kiosks.deactivate(id);
  }

  @Post('jobs/void-incomplete-sessions')
  @HttpCode(200)
  @Auth('ADMIN')
  @ResponseMessage('Sesiones incompletas procesadas.')
  voidIncompleteSessions(@CurrentUser() user: AuthenticatedUser, @RequestId() requestId: string) {
    return this.auditLogs.voidIncompleteSessions(toActor(user, requestId));
  }
}
