import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.schema';
import { readCookie, REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH, RefreshCookie } from './refresh-cookie';

const MS_PER_DAY = 86_400_000;

function buildCookies(nodeEnv: string): RefreshCookie {
  const values: Record<string, unknown> = { NODE_ENV: nodeEnv, REFRESH_TTL_DAYS: 30 };

  return new RefreshCookie({ get: (key: string) => values[key] } as unknown as ConfigService<Env, true>);
}

function buildResponse(): { cookie: jest.Mock; clearCookie: jest.Mock } {
  return { cookie: jest.fn(), clearCookie: jest.fn() };
}

describe('readCookie', () => {
  it('devuelve null sin header', () => {
    expect(readCookie(undefined, 'a')).toBeNull();
    expect(readCookie('', 'a')).toBeNull();
  });

  it('encuentra la cookie entre varias y decodifica su valor', () => {
    expect(readCookie('otra=1; xrlab_refresh=abc%2Ddef; tema=oscuro', 'xrlab_refresh')).toBe('abc-def');
  });

  it('no confunde nombres que solo comparten prefijo', () => {
    expect(readCookie('xrlab_refresh_old=viejo', 'xrlab_refresh')).toBeNull();
  });

  it('ignora partes sin "=" y valores vacíos', () => {
    expect(readCookie('basura; xrlab_refresh=', 'xrlab_refresh')).toBeNull();
  });

  it('devuelve null si el valor no se puede decodificar', () => {
    expect(readCookie('xrlab_refresh=%E0%A4%A', 'xrlab_refresh')).toBeNull();
  });
});

describe('RefreshCookie', () => {
  it('lee la cookie del request', () => {
    const request = { headers: { cookie: `${REFRESH_COOKIE_NAME}=token-1` } } as unknown as Request;

    expect(buildCookies('development').read(request)).toBe('token-1');
  });

  it('escribe la cookie httpOnly, SameSite=Lax, en /api/auth y con la vigencia del refresh', () => {
    const response = buildResponse();

    buildCookies('development').write(response as unknown as Response, 'token-1');

    expect(response.cookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, 'token-1', {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: REFRESH_COOKIE_PATH,
      maxAge: 30 * MS_PER_DAY,
    });
  });

  it('marca la cookie como Secure en producción', () => {
    const response = buildResponse();

    buildCookies('production').write(response as unknown as Response, 'token-1');

    expect(response.cookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, 'token-1', expect.objectContaining({ secure: true }));
  });

  it('borra la cookie con las mismas opciones de path, SameSite y Secure', () => {
    const response = buildResponse();

    buildCookies('production').clear(response as unknown as Response);

    expect(response.clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: REFRESH_COOKIE_PATH,
    });
  });
});
