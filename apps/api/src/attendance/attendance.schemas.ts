import { z } from 'zod';

const MAX_ACTIVITIES = 50;
const MAX_ACTIVITY_LENGTH = 1000;
const MAX_QR_TOKEN_LENGTH = 2000;

const clientInfoSchema = z
  .object({
    userAgent: z.string().max(500).optional(),
    timezone: z.string().max(100).optional(),
  })
  .optional();

const qrTokenSchema = z.string().min(20).max(MAX_QR_TOKEN_LENGTH);

export const attendanceScanSchema = z.object({
  qrToken: qrTokenSchema,
  clientInfo: clientInfoSchema,
});

export const attendanceExitSchema = z.object({
  qrToken: qrTokenSchema,
  attendanceSessionId: z.string().uuid(),
  activities: z.array(z.string().trim().min(1).max(MAX_ACTIVITY_LENGTH)).min(1).max(MAX_ACTIVITIES),
  clientInfo: clientInfoSchema,
});

export type AttendanceScanDto = z.output<typeof attendanceScanSchema>;
export type AttendanceExitDto = z.output<typeof attendanceExitSchema>;
