import { type FirebaseHashConfig, verifyFirebaseScrypt } from './firebase-scrypt';

/** Vector de prueba publicado en github.com/firebase/scrypt (README). */
const CONFIG: FirebaseHashConfig = {
  signerKey: Buffer.from(
    'jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==',
    'base64',
  ),
  saltSeparator: Buffer.from('Bw==', 'base64'),
  rounds: 8,
  memCost: 14,
};
const SALT = '42xEC+ixf3L2lw==';
const HASH = 'lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==';

describe('verifyFirebaseScrypt', () => {
  it('acepta la contraseña correcta del vector oficial de Firebase', async () => {
    await expect(verifyFirebaseScrypt('user1password', { hash: HASH, salt: SALT }, CONFIG)).resolves.toBe(true);
  });

  it('rechaza otra contraseña', async () => {
    await expect(verifyFirebaseScrypt('user1Password', { hash: HASH, salt: SALT }, CONFIG)).resolves.toBe(false);
  });

  it('rechaza sin lanzar error un hash con otro largo o vacío', async () => {
    await expect(verifyFirebaseScrypt('user1password', { hash: 'YWJj', salt: SALT }, CONFIG)).resolves.toBe(false);
    await expect(verifyFirebaseScrypt('user1password', { hash: '', salt: SALT }, CONFIG)).resolves.toBe(false);
  });

  it('rechaza si la clave de firma del proyecto no es la misma', async () => {
    const otherProject = { ...CONFIG, signerKey: Buffer.alloc(CONFIG.signerKey.length, 1) };

    await expect(verifyFirebaseScrypt('user1password', { hash: HASH, salt: SALT }, otherProject)).resolves.toBe(false);
  });
});
