/** Una franja semanal: `dayOfWeek` 1 = lunes … 7 = domingo; horas en formato HH:MM. */
export interface ScheduleBlock {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface StudentSchedule {
  id: string;
  periodId: string;
  weeklyMinutes: number;
  blocks: ScheduleBlock[];
  declaredAt: string;
  changeCount: number;
  changesRemaining: number;
  lastChangedAt: string | null;
  lastChangeReason: string | null;
}

/** Lo que ve el estudiante al entrar: su horario del período activo, si ya lo declaró. */
export interface StudentHomeInfo {
  student: { id: string; firstName: string; lastName: string };
  activePeriod: { id: string; name: string } | null;
  schedule: StudentSchedule | null;
  scheduleRequired: boolean;
  pendingObservation: PendingObservation | null;
}

export interface PendingObservation {
  attendanceSessionId: string;
  entryAt: string;
}

export interface ScheduleStatusRow {
  studentId: string;
  studentName: string;
  email: string;
  hasSchedule: boolean;
  weeklyMinutes: number | null;
  changeCount: number | null;
  declaredAt: string | null;
}

export interface SchedulePage<T> {
  rows: T[];
  total: number;
  limit: number;
  offset: number;
}
