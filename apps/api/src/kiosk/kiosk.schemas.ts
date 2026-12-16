import { z } from 'zod';

const MAX_BATCH_SECONDS = 120;

export const openSessionSchema = z.object({
  kioskCode: z.string().trim().min(1).max(64).default('XR-KIOSK-01'),
});

export const closeSessionSchema = z.object({
  kioskSessionId: z.string().uuid(),
});

export const qrBatchSchema = z.object({
  kioskSessionId: z.string().uuid(),
  batchSeconds: z.number().int().positive().max(MAX_BATCH_SECONDS).optional(),
});

export type OpenSessionDto = z.output<typeof openSessionSchema>;
export type CloseSessionDto = z.output<typeof closeSessionSchema>;
export type QrBatchDto = z.output<typeof qrBatchSchema>;
