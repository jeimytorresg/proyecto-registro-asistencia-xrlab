import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { AdminAttendanceService } from './admin-attendance.service';
import type { AttendanceListFilters } from './admin.types';

/** Tope de filas de una exportación; el listado interactivo se limita a 100. */
export const EXPORT_MAX_ROWS = 5000;

const COLUMNS = [
  { header: 'Estudiante', key: 'studentName', width: 28 },
  { header: 'Correo', key: 'studentEmail', width: 32 },
  { header: 'Docente', key: 'teacherEmail', width: 32 },
  { header: 'Periodo', key: 'periodName', width: 24 },
  { header: 'Kiosko', key: 'kioskCode', width: 18 },
  { header: 'Entrada', key: 'entryAt', width: 26 },
  { header: 'Salida', key: 'exitAt', width: 26 },
  { header: 'Duración minutos', key: 'durationMinutes', width: 18 },
  { header: 'Estado', key: 'status', width: 24 },
  { header: 'Origen', key: 'source', width: 20 },
  { header: 'Actividades', key: 'activities', width: 60 },
  { header: 'En su horario', key: 'withinSchedule', width: 16 },
  { header: 'Motivo fuera de horario', key: 'scheduleObservation', width: 50 },
];

function withinScheduleLabel(value: boolean | null): string {
  if (value === null) {
    return '';
  }

  return value ? 'Sí' : 'No';
}

@Injectable()
export class AttendanceExportService {
  constructor(private readonly attendance: AdminAttendanceService) {}

  async toExcel(user: AuthenticatedUser, filters: AttendanceListFilters): Promise<Buffer> {
    const result = await this.attendance.list(user, filters, EXPORT_MAX_ROWS);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'XRLAB';
    workbook.created = new Date();

    const worksheet = workbook.addWorksheet('Asistencias');
    worksheet.columns = COLUMNS;
    worksheet.getRow(1).font = { bold: true };

    for (const row of result.rows) {
      worksheet.addRow({
        studentName: row.studentName,
        studentEmail: row.studentEmail,
        teacherEmail: row.teacherEmail ?? '',
        periodName: row.periodName,
        kioskCode: row.kioskCode ?? '',
        entryAt: row.entryAt,
        exitAt: row.exitAt ?? '',
        durationMinutes: row.durationMinutes ?? '',
        status: row.status,
        source: row.source,
        activities: row.activities.map((activity) => activity.description).join('\n'),
        withinSchedule: withinScheduleLabel(row.entryWithinSchedule),
        scheduleObservation: row.scheduleObservation ?? '',
      });
    }

    worksheet.views = [{ state: 'frozen', ySplit: 1 }];
    worksheet.autoFilter = 'A1:M1';

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}
