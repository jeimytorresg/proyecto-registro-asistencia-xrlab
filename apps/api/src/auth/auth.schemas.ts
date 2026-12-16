import { z } from 'zod';

/** Misma política que el frontend (`apps/web/src/app/core/models/password-policy.ts`). */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const emailSchema = z.string().trim().toLowerCase().email('Ingrese un correo válido.').max(254);

const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`)
  .max(PASSWORD_MAX_LENGTH, `La contraseña no puede superar ${PASSWORD_MAX_LENGTH} caracteres.`)
  .regex(/\p{L}/u, 'La contraseña debe incluir al menos una letra.')
  .regex(/\d/, 'La contraseña debe incluir al menos un número.');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200).optional() }).optional();

export const verifyPasswordSchema = z.object({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) });

export const setPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: newPasswordSchema,
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const accessStatusSchema = z.object({ email: emailSchema });

export const firstAccessSchema = z
  .object({
    email: emailSchema,
    password: newPasswordSchema,
    passwordConfirmation: z.string().max(PASSWORD_MAX_LENGTH),
  })
  .refine((body) => body.password === body.passwordConfirmation, {
    message: 'Las contraseñas no coinciden.',
    path: ['passwordConfirmation'],
  });

export type LoginDto = z.output<typeof loginSchema>;
export type RefreshDto = z.output<typeof refreshSchema>;
export type VerifyPasswordDto = z.output<typeof verifyPasswordSchema>;
export type SetPasswordDto = z.output<typeof setPasswordSchema>;
export type ForgotPasswordDto = z.output<typeof forgotPasswordSchema>;
export type AccessStatusDto = z.output<typeof accessStatusSchema>;
export type FirstAccessDto = z.output<typeof firstAccessSchema>;
