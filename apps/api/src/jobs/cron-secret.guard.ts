import { createHash, timingSafeEqual } from 'node:crypto';
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { ApiError } from '../common/api-error';
import type { Env } from '../config/env.schema';

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/**
 * Deja pasar solo a Vercel Cron: exige `Authorization: Bearer <CRON_SECRET>`. Compara los hashes en tiempo
 * constante (así la longitud del valor recibido tampoco filtra nada) y nunca registra el valor.
 */
@Injectable()
export class CronSecretGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Env, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const secret = this.config.get('CRON_SECRET', { infer: true });

    if (!secret) {
      throw new ApiError(503, 'JOBS_DISABLED', 'Los jobs programados no están configurados (falta CRON_SECRET).');
    }

    const header = context.switchToHttp().getRequest<Request>().header('Authorization') ?? '';
    const received = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';

    if (!received || !timingSafeEqual(digest(received), digest(secret))) {
      throw new ApiError(401, 'CRON_UNAUTHORIZED', 'No autorizado para ejecutar jobs.');
    }

    return true;
  }
}
