import { z } from 'zod';

export const DEVICE_ERROR_CONTEXTS = [
  'CAMERA_START',
  'CAMERA_PLAY',
  'CAMERA_SWITCH',
  'QR_DECODER',
  'QR_DECODE_TIMEOUT',
  'IMAGE_DECODE',
  'UNSUPPORTED_BROWSER',
] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = z.string().trim().regex(ISO_DATE, 'Use el formato AAAA-MM-DD');
const shortText = (max: number) => z.string().trim().max(max);

/** Datos del navegador que ayudan a entender la falla. Nada de esto identifica a la persona más que su sesión. */
const clientSchema = z
  .object({
    userAgent: shortText(500),
    platform: shortText(100).optional(),
    language: shortText(35).optional(),
    timezone: shortText(100).optional(),
    secureContext: z.boolean(),
    standalone: z.boolean(),
    hasMediaDevices: z.boolean(),
    hasBarcodeDetector: z.boolean(),
    inAppBrowser: z.boolean(),
    permissionState: z.enum(['granted', 'denied', 'prompt', 'unknown']).optional(),
    cameraLabel: shortText(200).optional(),
    cameraCount: z.number().int().min(0).max(20).optional(),
    videoSettings: z
      .object({
        width: z.number().int().min(0).max(10_000).optional(),
        height: z.number().int().min(0).max(10_000).optional(),
        facingMode: shortText(20).optional(),
        frameRate: z.number().min(0).max(1000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const deviceErrorSchema = z
  .object({
    context: z.enum(DEVICE_ERROR_CONTEXTS),
    errorName: z.string().trim().min(1).max(100),
    errorMessage: shortText(1000).optional(),
    occurredAt: z.iso.datetime({ offset: true }),
    client: clientSchema,
  })
  .strict();

export const deviceErrorQuerySchema = z.object({
  errorName: shortText(100).min(1).optional(),
  context: z.enum(DEVICE_ERROR_CONTEXTS).optional(),
  browserFamily: shortText(40).min(1).optional(),
  studentEmail: shortText(254).min(1).optional(),
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const deviceErrorSummaryQuerySchema = z.object({
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
});

export type DeviceErrorDto = z.output<typeof deviceErrorSchema>;
export type DeviceErrorQueryDto = z.output<typeof deviceErrorQuerySchema>;
export type DeviceErrorSummaryQueryDto = z.output<typeof deviceErrorSummaryQuerySchema>;
