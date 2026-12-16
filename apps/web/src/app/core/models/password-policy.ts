/** Política de contraseñas. Debe coincidir con la de la API (`apps/api/src/auth/auth.schemas.ts`). */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Devuelve el primer problema de una contraseña nueva, o `null` si cumple la política. */
export function newPasswordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Usa al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Usa como máximo ${PASSWORD_MAX_LENGTH} caracteres.`;
  }
  if (!/\p{L}/u.test(password)) {
    return 'Incluye al menos una letra.';
  }
  if (!/\d/.test(password)) {
    return 'Incluye al menos un número.';
  }
  return null;
}
