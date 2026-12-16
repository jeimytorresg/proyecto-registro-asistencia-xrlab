import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { hashOpaqueToken } from './token.service';

export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_WINDOW_MINUTES = 15;

/** Clave del contador de una cuenta: sha256 del correo normalizado (sin espacios, en minúsculas). */
export function loginAttemptKey(email: string): string {
  return hashOpaqueToken(`login:${email.trim().toLowerCase()}`);
}

/**
 * Límite de intentos fallidos de login por cuenta, guardado en Postgres para que lo compartan todas las
 * instancias serverless: el rate limit por IP vive en la memoria de cada instancia y no frena un ataque
 * distribuido contra un mismo correo. La clave es el sha256 del correo, para no guardar correos en claro.
 */
@Injectable()
export class LoginAttemptsService {
  constructor(private readonly db: DatabaseService) {}

  async isBlocked(email: string): Promise<boolean> {
    const result = await this.db.query<{ blocked: boolean }>(
      `select failures >= $2 and window_started_at > now() - make_interval(mins => $3) as blocked
       from auth_attempts where key = $1`,
      [this.key(email), LOGIN_MAX_FAILURES, LOGIN_WINDOW_MINUTES],
    );

    return result.rows[0]?.blocked ?? false;
  }

  /** Suma un fallo; si la ventana ya venció, el conteo vuelve a empezar en 1. */
  async recordFailure(email: string): Promise<void> {
    await this.db.query(
      `insert into auth_attempts (key, failures, window_started_at) values ($1, 1, now())
       on conflict (key) do update set
         failures = case
           when auth_attempts.window_started_at <= now() - make_interval(mins => $2) then 1
           else auth_attempts.failures + 1
         end,
         window_started_at = case
           when auth_attempts.window_started_at <= now() - make_interval(mins => $2) then now()
           else auth_attempts.window_started_at
         end`,
      [this.key(email), LOGIN_WINDOW_MINUTES],
    );
  }

  async clear(email: string): Promise<void> {
    await this.db.query('delete from auth_attempts where key = $1', [this.key(email)]);
  }

  private key(email: string): string {
    return loginAttemptKey(email);
  }
}
