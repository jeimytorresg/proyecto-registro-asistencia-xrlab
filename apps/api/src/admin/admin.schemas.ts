import { z } from 'zod';

const MAX_ACTIVITIES = 50;
const MAX_ACTIVITY_LENGTH = 1000;
const MAX_NAME_LENGTH = 200;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const text = (max = MAX_NAME_LENGTH): z.ZodString => z.string().trim().min(1).max(max);
const email = z.string().trim().toLowerCase().email().max(254);
const isoDate = z.string().trim().regex(ISO_DATE, 'Use el formato AAAA-MM-DD');
const pagination = (maxLimit: number) => ({
  limit: z.coerce.number().int().min(1).max(maxLimit).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const attendanceQuerySchema = z.object({
  periodId: z.string().uuid().optional(),
  status: z.enum(['OPEN', 'COMPLETED', 'INCOMPLETE_AUTO_VOIDED', 'MANUAL_CREATED', 'MANUAL_CORRECTED']).optional(),
  source: z.enum(['STUDENT_QR', 'TEACHER_MANUAL', 'ADMIN_MANUAL']).optional(),
  scheduleFlag: z.enum(['OUTSIDE', 'PENDING_OBSERVATION']).optional(),
  studentEmail: text().optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  ...pagination(5000),
});

export const auditQuerySchema = z.object({
  actor: text().optional(),
  action: text().optional(),
  entityType: text().optional(),
  source: text().optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  ...pagination(100),
});

export const catalogItemSchema = z.object({ name: text() });

export const saveStudentSchema = z.object({
  id: z.string().uuid().optional(),
  universityCode: text(64),
  email,
  firstName: text(),
  lastName: text(),
  careerId: z.string().uuid().nullable().optional(),
  practiceTypeId: z.string().uuid().nullable().optional(),
  teacherId: z.string().uuid().nullable().optional(),
  active: z.boolean().optional(),
});

export const saveTeacherSchema = z.object({
  id: z.string().uuid().optional(),
  institutionalEmail: email,
  firstName: text(),
  lastName: text(),
  active: z.boolean().optional(),
});

export const savePeriodSchema = z.object({
  id: z.string().uuid().optional(),
  name: text(),
  startDate: isoDate,
  endDate: isoDate,
});

export const saveKioskSchema = z.object({
  id: z.string().uuid().optional(),
  code: text(64),
  name: text(),
  location: text(),
  active: z.boolean().optional(),
});

export const manualRecordSchema = z.object({
  attendanceSessionId: z.string().uuid().optional(),
  studentId: z.string().uuid(),
  teacherId: z.string().uuid().nullable().optional(),
  academicPeriodId: z.string().uuid().nullable().optional(),
  kioskId: z.string().uuid().nullable().optional(),
  entryAt: z.iso.datetime({ offset: true, local: true }),
  exitAt: z.iso.datetime({ offset: true, local: true }),
  activities: z.array(text(MAX_ACTIVITY_LENGTH)).min(1).max(MAX_ACTIVITIES),
  reason: z.string().trim().min(5).max(MAX_ACTIVITY_LENGTH),
});

export type AttendanceQueryDto = z.output<typeof attendanceQuerySchema>;
export type AuditQueryDto = z.output<typeof auditQuerySchema>;
export type CatalogItemDto = z.output<typeof catalogItemSchema>;
export type SaveStudentDto = z.output<typeof saveStudentSchema>;
export type SaveTeacherDto = z.output<typeof saveTeacherSchema>;
export type SavePeriodDto = z.output<typeof savePeriodSchema>;
export type SaveKioskDto = z.output<typeof saveKioskSchema>;
export type ManualRecordDto = z.output<typeof manualRecordSchema>;
