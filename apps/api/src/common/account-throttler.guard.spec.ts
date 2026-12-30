import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ThrottlerModuleOptions, ThrottlerStorage } from '@nestjs/throttler';
import { Auth } from '../auth/auth.decorators';
import type { TokenService } from '../auth/token.service';
import { AccountThrottlerGuard } from './account-throttler.guard';

const IP = '10.0.0.1';

class PublicController {
  login(): void {}
}

@Auth()
class PrivateController {
  schedule(): void {}
}

function contextOf(controller: object, handler: () => void): ExecutionContext {
  return { getClass: () => controller, getHandler: () => handler } as unknown as ExecutionContext;
}

const PRIVATE_ROUTE = contextOf(PrivateController, PrivateController.prototype.schedule);
const PUBLIC_ROUTE = contextOf(PublicController, PublicController.prototype.login);

class ExposedGuard extends AccountThrottlerGuard {
  track(authorization?: string, route = PRIVATE_ROUTE): Promise<string> {
    return this.getTracker({ ip: IP, headers: { authorization } }, route);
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

  it('en una ruta pública cuenta por IP aunque envíen un token válido', async () => {
    await expect(build().track('Bearer valido-ana', PUBLIC_ROUTE)).resolves.toBe(IP);
  });

  it.each([undefined, '', 'Bearer ', 'Bearer inventado', 'Basic valido-ana'])(
    'sin un token válido cuenta por IP (%s)',
    async (authorization) => {
      await expect(build().track(authorization)).resolves.toBe(IP);
    },
  );
});
