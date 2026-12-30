import { Reflector } from '@nestjs/core';
import type { ThrottlerModuleOptions, ThrottlerStorage } from '@nestjs/throttler';
import type { TokenService } from '../auth/token.service';
import { AccountThrottlerGuard } from './account-throttler.guard';

const IP = '10.0.0.1';

class ExposedGuard extends AccountThrottlerGuard {
  track(authorization?: string): Promise<string> {
    return this.getTracker({ ip: IP, headers: { authorization } });
  }
}

function build(): ExposedGuard {
  const tokens = {
    verifyAccessToken: jest.fn((token: string) =>
      Promise.resolve(token.startsWith('valido-') ? { sub: token.replace('valido-', ''), role: 'STUDENT', issuedAt: 0 } : null),
    ),
  };

  return new ExposedGuard(
    [] as unknown as ThrottlerModuleOptions,
    {} as ThrottlerStorage,
    new Reflector(),
    tokens as unknown as TokenService,
  );
}

describe('AccountThrottlerGuard', () => {
  it('dos cuentas en la misma red cuentan aparte', async () => {
    const guard = build();

    const [ana, luis] = [await guard.track('Bearer valido-ana'), await guard.track('Bearer valido-luis')];

    expect(ana).not.toBe(luis);
    expect(ana).not.toBe(IP);
  });

  it.each([undefined, '', 'Bearer ', 'Bearer inventado', 'Basic valido-ana'])(
    'sin un token válido cuenta por IP (%s)',
    async (authorization) => {
      await expect(build().track(authorization)).resolves.toBe(IP);
    },
  );
});
