import { firstAccessSchema, refreshSchema, setPasswordSchema, verifyPasswordSchema } from './auth.schemas';

const VALID = 'Clave.Nueva1';

describe('auth.schemas', () => {
  describe('refreshSchema', () => {
    it('acepta un body vacío o ausente porque el token viaja en la cookie', () => {
      expect(refreshSchema.safeParse(undefined).success).toBe(true);
      expect(refreshSchema.safeParse({}).success).toBe(true);
    });

    it('si llega un refresh token en el body, valida su largo', () => {
      expect(refreshSchema.safeParse({ refreshToken: 'corto' }).success).toBe(false);
      expect(refreshSchema.safeParse({ refreshToken: 'r'.repeat(43) }).success).toBe(true);
    });
  });

  describe('verifyPasswordSchema', () => {
    it('exige una contraseña no vacía de hasta 128 caracteres', () => {
      expect(verifyPasswordSchema.safeParse({ password: '' }).success).toBe(false);
      expect(verifyPasswordSchema.safeParse({ password: 'x'.repeat(129) }).success).toBe(false);
      expect(verifyPasswordSchema.safeParse({ password: 'Clave123' }).success).toBe(true);
    });
  });

  describe('política de contraseñas', () => {
    it.each([
      ['menos de 8 caracteres', 'Abc1234', 'al menos 8'],
      ['sin letras', '12345678', 'una letra'],
      ['sin números', 'SoloLetras', 'un número'],
    ])('rechaza una contraseña con %s', (_label, password, message) => {
      const result = setPasswordSchema.safeParse({ token: 't'.repeat(43), password });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toContain(message);
    });

    it('acepta letras con tilde o ñ como letras', () => {
      expect(setPasswordSchema.safeParse({ token: 't'.repeat(43), password: 'ñandú2026' }).success).toBe(true);
    });

    it('rechaza más de 128 caracteres', () => {
      const password = `a1${'x'.repeat(127)}`;

      expect(setPasswordSchema.safeParse({ token: 't'.repeat(43), password }).success).toBe(false);
    });
  });

  describe('firstAccessSchema', () => {
    it('normaliza el correo y acepta la contraseña confirmada', () => {
      const result = firstAccessSchema.parse({
        email: '  Nueva@XRLab.test ',
        password: VALID,
        passwordConfirmation: VALID,
      });

      expect(result).toEqual({ email: 'nueva@xrlab.test', password: VALID, passwordConfirmation: VALID });
    });

    it('rechaza si la confirmación no coincide, señalando ese campo', () => {
      const result = firstAccessSchema.safeParse({
        email: 'nueva@xrlab.test',
        password: VALID,
        passwordConfirmation: `${VALID}x`,
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['passwordConfirmation']);
      expect(result.error?.issues[0]?.message).toBe('Las contraseñas no coinciden.');
    });
  });
});
