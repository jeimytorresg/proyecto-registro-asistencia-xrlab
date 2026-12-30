import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { limitConcurrency } from '../common/limit-concurrency';

const HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
const MAX_SIMULTANEOUS_HASHES = 2;

@Injectable()
export class PasswordService {
  /** Hash falso, calculado una vez, para gastar el mismo tiempo cuando el correo no existe. */
  private dummyHash: Promise<string> | undefined;
  private readonly takeTurn = limitConcurrency(MAX_SIMULTANEOUS_HASHES);

  hash(plain: string): Promise<string> {
    return this.takeTurn(() => argon2.hash(plain, HASH_OPTIONS));
  }

  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, HASH_OPTIONS);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await this.takeTurn(() => argon2.verify(hash, plain));
    } catch {
      return false;
    }
  }

  /** Verifica contra un hash falso; siempre devuelve false. Mitiga la enumeración de cuentas por tiempo. */
  async verifyDummy(plain: string): Promise<false> {
    this.dummyHash ??= this.hash('xrlab-dummy-password');
    await this.verify(await this.dummyHash, plain);

    return false;
  }
}
