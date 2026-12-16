import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../config/env.schema';

export const REFRESH_COOKIE_NAME = 'xrlab_refresh';
export const REFRESH_COOKIE_PATH = '/api/auth';

const MS_PER_DAY = 86_400_000;

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) {
    return null;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator === -1 || part.slice(0, separator).trim() !== name) {
      continue;
    }

    try {
      return decodeURIComponent(part.slice(separator + 1).trim()) || null;
    } catch {
      return null;
    }
  }

  return null;
}

@Injectable()
export class RefreshCookie {
  constructor(private readonly config: ConfigService<Env, true>) {}

  read(request: Request): string | null {
    return readCookie(request.headers.cookie, REFRESH_COOKIE_NAME);
  }

  write(response: Response, refreshToken: string): void {
    const refreshDays = this.config.get('REFRESH_TTL_DAYS', { infer: true });

    response.cookie(REFRESH_COOKIE_NAME, refreshToken, {
      ...this.baseOptions(),
      maxAge: refreshDays * MS_PER_DAY,
    });
  }

  clear(response: Response): void {
    response.clearCookie(REFRESH_COOKIE_NAME, this.baseOptions());
  }

  private baseOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.get('NODE_ENV', { infer: true }) === 'production',
      path: REFRESH_COOKIE_PATH,
    };
  }
}
