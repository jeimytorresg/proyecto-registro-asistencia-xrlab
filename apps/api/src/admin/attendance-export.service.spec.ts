import ExcelJS from 'exceljs';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import type { AdminAttendanceService } from './admin-attendance.service';
import { AttendanceExportService, EXPORT_MAX_ROWS } from './attendance-export.service';
import type { AdminAttendanceRow, AttendanceListFilters } from './admin.types';

const user = { id: 'u', role: 'ADMIN' } as unknown as AuthenticatedUser;
/** Posición (base 1) de cada columna en la hoja. */
const COL = { studentName: 1, studentEmail: 2, teacherEmail: 3, kioskCode: 5, exitAt: 7, durationMinutes: 8, activities: 11, withinSchedule: 12, scheduleObservation: 13 };
const filters: AttendanceListFilters = { limit: 5000, offset: 0 };

function buildRow(overrides: Partial<AdminAttendanceRow> = {}): AdminAttendanceRow {
  return {
    id: 'att-1',
    studentEmail: 'est@xrlab.test',
    studentName: 'Est Udiante',
    teacherEmail: 'doc@xrlab.test',
    periodName: '2026-I',
    kioskCode: 'XR-KIOSK-01',
    entryAt: '2026-03-01T10:00:00.000Z',
    exitAt: '2026-03-01T12:00:00.000Z',
    durationMinutes: 120,
    status: 'COMPLETED',
    source: 'STUDENT_QR',
    activities: [
      { id: 'a-1', description: 'Pruebas' },
      { id: 'a-2', description: 'Revisión' },
    ],
    entryWithinSchedule: true,
    scheduleObservation: null,
    ...overrides,
  };
}

async function exportRows(rows: AdminAttendanceRow[]): Promise<{
  worksheet: ExcelJS.Worksheet;
  list: jest.Mock;
}> {
  const list = jest.fn().mockResolvedValue({ rows, total: rows.length, limit: EXPORT_MAX_ROWS, offset: 0 });
  const service = new AttendanceExportService({ list } as unknown as AdminAttendanceService);
  const buffer = await service.toExcel(user, filters);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  return { worksheet: workbook.getWorksheet('Asistencias')!, list };
}

describe('AttendanceExportService.toExcel', () => {
  it('pide al listado hasta EXPORT_MAX_ROWS filas con el usuario y los filtros recibidos', async () => {
    const { list } = await exportRows([buildRow()]);

    expect(list).toHaveBeenCalledWith(user, filters, EXPORT_MAX_ROWS);
    expect(EXPORT_MAX_ROWS).toBe(5000);
  });

  it('genera la hoja Asistencias con encabezados en español', async () => {
    const { worksheet } = await exportRows([]);

    const headers = (worksheet.getRow(1).values as unknown[]).slice(1);
    expect(headers).toEqual([
      'Estudiante',
      'Correo',
      'Docente',
      'Periodo',
      'Kiosko',
      'Entrada',
      'Salida',
      'Duración minutos',
      'Estado',
      'Origen',
      'Actividades',
      'En su horario',
      'Motivo fuera de horario',
    ]);
    expect(worksheet.rowCount).toBe(1);
  });

  it('escribe una fila por asistencia con las actividades separadas por salto de línea', async () => {
    const { worksheet } = await exportRows([buildRow()]);

    const row = worksheet.getRow(2);
    expect(row.getCell(COL.studentName).value).toBe('Est Udiante');
    expect(row.getCell(COL.studentEmail).value).toBe('est@xrlab.test');
    expect(row.getCell(COL.durationMinutes).value).toBe(120);
    expect(row.getCell(COL.activities).value).toBe('Pruebas\nRevisión');
  });

  it.each([
    [true, null, 'Sí', ''],
    [false, 'Vine a practicar', 'No', 'Vine a practicar'],
    [null, null, '', ''],
  ])('con entrada en horario = %s escribe si estaba en horario y el motivo', async (within, reason, label, text) => {
    const { worksheet } = await exportRows([buildRow({ entryWithinSchedule: within, scheduleObservation: reason })]);

    const row = worksheet.getRow(2);
    expect(row.getCell(COL.withinSchedule).value ?? '').toBe(label);
    expect(row.getCell(COL.scheduleObservation).value ?? '').toBe(text);
  });

  it('deja vacíos los campos nulos (docente, kiosko, salida y duración)', async () => {
    const { worksheet } = await exportRows([
      buildRow({ teacherEmail: null, kioskCode: null, exitAt: null, durationMinutes: null, activities: [] }),
    ]);

    const row = worksheet.getRow(2);
    for (const column of [COL.teacherEmail, COL.kioskCode, COL.exitAt, COL.durationMinutes, COL.activities]) {
      expect(row.getCell(column).value ?? '').toBe('');
    }
  });

  it('devuelve un Buffer con firma de archivo xlsx (zip)', async () => {
    const list = jest.fn().mockResolvedValue({ rows: [], total: 0, limit: EXPORT_MAX_ROWS, offset: 0 });
    const service = new AttendanceExportService({ list } as unknown as AdminAttendanceService);

    const buffer = await service.toExcel(user, filters);

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 2).toString('latin1')).toBe('PK');
  });
});
