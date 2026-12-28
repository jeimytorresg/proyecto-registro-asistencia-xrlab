import { z } from 'zod';

const MAX_ACTIVITIES = 50;
const MAX_ACTIVITY_LENGTH = 1000;
const MAX_QR_TOKEN_LENGTH = 2000;
const MIN_OBSERVATION_LENGTH = 10;
const MAX_OBSERVATION_LENGTH = 1000;

const clientInfoSchema = z
  .object({
    userAgent: z.string().max(500).optional(),
    timezone: z.string().max(100).optional(),
  })
  .optional();

const qrTokenSchema = z.string().min(20).max(MAX_QR_TOKEN_LENGTH);

const observationSchema = z
  .string()
  .trim()
  .max(MAX_OBSERVATION_LENGTH)
  .refine((text) => [...text].length >= MIN_OBSERVATION_LENGTH, {
    message: `Escribe al menos ${MIN_OBSERVATION_LENGTH} caracteres.`,
  });

export const attendanceScanSchema = z.object({
  qrToken: qrTokenSchema,
  clientInfo: clientInfoSchema,
});

export const attendanceExitSchema = z.object({
  qrToken: qrTokenSchema,
  attendanceSessionId: z.string().uuid(),
  activities: z.array(z.string().trim().min(1).max(MAX_ACTIVITY_LENGTH)).min(1).max(MAX_ACTIVITIES),
  observation: observationSchema.optional(),
  clientInfo: clientInfoSchema,
});

export const attendanceObservationSchema = z.object({ observation: observationSchema });

export type AttendanceScanDto = z.output<typeof attendanceScanSchema>;
export type AttendanceExitDto = z.output<typeof attendanceExitSchema>;
export type AttendanceObservationDto = z.output<typeof attendanceObservationSchema>;
