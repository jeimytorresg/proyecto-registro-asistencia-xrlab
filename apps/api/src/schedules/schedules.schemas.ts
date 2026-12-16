import { z } from 'zod';
import { MAX_BLOCKS, scheduleProblems } from './schedule-rules';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_LIST_LIMIT = 100;

const blockSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(7),
  startTime: z.string().regex(TIME, 'Use el formato HH:MM'),
  endTime: z.string().regex(TIME, 'Use el formato HH:MM'),
});

const blocksSchema = z
  .array(blockSchema)
  .min(1)
  .max(MAX_BLOCKS)
  .superRefine((blocks, context) => {
    for (const message of scheduleProblems(blocks)) {
      context.addIssue({ code: 'custom', message });
    }
  });

export const declareScheduleSchema = z.object({ blocks: blocksSchema });
export type DeclareScheduleDto = z.infer<typeof declareScheduleSchema>;

export const changeScheduleSchema = declareScheduleSchema.extend({
  reason: z.string().trim().min(5, 'Escribe el motivo del cambio (al menos 5 caracteres).').max(500),
});
export type ChangeScheduleDto = z.infer<typeof changeScheduleSchema>;

export const scheduleListQuerySchema = z.object({
  missingOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  studentEmail: z.string().trim().max(254).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type ScheduleListQuery = z.infer<typeof scheduleListQuerySchema>;
