import * as argon2 from 'argon2';
import { PasswordService } from './password.service';

const PASSWORD = 'contraseña-correcta-1';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('usa argon2id con los parámetros mínimos de OWASP', async () => {
    const hash = await passwords.hash(PASSWORD);

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(passwords.needsRehash(hash)).toBe(false);
    await expect(passwords.verify(hash, PASSWORD)).resolves.toBe(true);
    await expect(passwords.verify(hash, 'otra')).resolves.toBe(false);
  });

  it('acepta las contraseñas guardadas con parámetros anteriores y pide renovarlas', async () => {
    const older = await argon2.hash(PASSWORD, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 4 });

    await expect(passwords.verify(older, PASSWORD)).resolves.toBe(true);
    expect(passwords.needsRehash(older)).toBe(true);
  });

  it('un hash ilegible no es válido', async () => {
    await expect(passwords.verify('x', PASSWORD)).resolves.toBe(false);
    await expect(passwords.verifyDummy(PASSWORD)).resolves.toBe(false);
  });
});
