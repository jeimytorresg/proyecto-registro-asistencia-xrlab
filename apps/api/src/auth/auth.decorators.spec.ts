import 'reflect-metadata';
import { type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Auth, CurrentUser } from './auth.decorators';
import { type AuthenticatedUser, JwtAuthGuard, ROLES_KEY } from './jwt-auth.guard';

type ParamFactory = (data: unknown, context: ExecutionContext) => AuthenticatedUser;

function extractCurrentUserFactory(): ParamFactory {
  class Sample {
    handler(@CurrentUser() _user: AuthenticatedUser): void {}
  }

  const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, Sample, 'handler') as Record<string, { factory: ParamFactory }>;

  return Object.values(metadata)[0]!.factory;
}

const contextWith = (request: Record<string, unknown>): ExecutionContext =>
  ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;

describe('Auth', () => {
  class Sample {
    @Auth('ADMIN', 'TEACHER')
    restricted(): void {}

    @Auth()
    anyRole(): void {}
  }

  it('guarda los roles permitidos y registra JwtAuthGuard', () => {
    expect(Reflect.getMetadata(ROLES_KEY, Sample.prototype.restricted)).toEqual(['ADMIN', 'TEACHER']);
    expect(Reflect.getMetadata(GUARDS_METADATA, Sample.prototype.restricted)).toEqual([JwtAuthGuard]);
  });

  it('sin roles guarda una lista vacía (cualquier sesión válida)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, Sample.prototype.anyRole)).toEqual([]);
  });
});

describe('CurrentUser', () => {
  const factory = extractCurrentUserFactory();

  it('devuelve el usuario que dejó JwtAuthGuard en la petición', () => {
    const authUser = { id: 'u-1', email: 'a@x.test', role: 'ADMIN' } as AuthenticatedUser;

    expect(factory(undefined, contextWith({ authUser }))).toBe(authUser);
  });

  it('lanza un error claro si falta el decorador @Auth()', () => {
    expect(() => factory(undefined, contextWith({}))).toThrow('falta el decorador @Auth()');
  });
});
