import type { ScheduleBlock } from './schedule-rules';

export const SCHEDULE_CHANGES_PER_PERIOD = 1;

export interface StudentSchedule {
  id: string;
  periodId: string;
  weeklyMinutes: number;
  blocks: ScheduleBlock[];
  declaredAt: string;
  declaredByUserId: string;
  changeCount: number;
  changesRemaining: number;
  lastChangedAt: string | null;
  lastChangeReason: string | null;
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

export interface ScheduleStatusFilters {
  missingOnly: boolean;
  studentEmail?: string;
  limit: number;
  offset: number;
}

export interface StudentHome {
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
