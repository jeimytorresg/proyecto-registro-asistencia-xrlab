import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiError } from '../common/api-error';
import type { Env } from '../config/env.schema';
import type { QrBatch, QrTokenPayload, SignedQrToken, VerifyQrTokenOptions } from './qr-token.types';

const TOKEN_VERSION = 1 as const;
const CLOCK_SKEW_MS = 3000;
const MS_PER_SECOND = 1000;

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function parseBase64UrlJson<T>(value: string): T {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as T;
  } catch {
    throw new ApiError(400, 'QR_INVALID', 'El código QR no tiene un formato válido.');
  }
}

function safeEqualString(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function isValidPayloadShape(payload: QrTokenPayload | null | undefined): payload is QrTokenPayload {
  return (
    !!payload &&
    payload.v === TOKEN_VERSION &&
    typeof payload.kioskId === 'string' &&
    payload.kioskId.length > 0 &&
    typeof payload.kioskSessionId === 'string' &&
    payload.kioskSessionId.length > 0 &&
    typeof payload.jti === 'string' &&
    payload.jti.length > 0 &&
    typeof payload.iat === 'string' &&
    typeof payload.exp === 'string' &&
    Number.isInteger(payload.seq)
  );
}

/** Genera y verifica los tokens QR rotativos del kiosko (JWT HS256 firmado con `QR_SIGNING_KEY`). */
@Injectable()
export class QrTokenService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get ttlSeconds(): number {
    return this.config.get('QR_TOKEN_TTL_SECONDS', { infer: true });
  }

  private get rotateSeconds(): number {
    return this.config.get('QR_ROTATE_SECONDS', { infer: true });
  }

  private get maxBatchSeconds(): number {
    return this.config.get('QR_BATCH_SECONDS', { infer: true });
  }

  private sign(unsignedToken: string): string {
    return createHmac('sha256', this.config.get('QR_SIGNING_KEY', { infer: true }))
      .update(unsignedToken)
      .digest('base64url');
  }

  isPayloadExpired(payload: QrTokenPayload): boolean {
    return new Date(payload.exp).getTime() + CLOCK_SKEW_MS < Date.now();
  }

  generateToken(params: { kioskCode: string; kioskSessionId: string; validFrom: Date; seq: number }): SignedQrToken {
    const expiresAt = new Date(params.validFrom.getTime() + this.ttlSeconds * MS_PER_SECOND);

    const payload: QrTokenPayload = {
      v: TOKEN_VERSION,
      kioskId: params.kioskCode,
      kioskSessionId: params.kioskSessionId,
      jti: randomUUID(),
      iat: params.validFrom.toISOString(),
      exp: expiresAt.toISOString(),
      seq: params.seq,
    };

    const unsignedToken = `${base64UrlJson({ alg: 'HS256', typ: 'JWT' })}.${base64UrlJson(payload)}`;

    return {
      seq: payload.seq,
      jti: payload.jti,
      token: `${unsignedToken}.${this.sign(unsignedToken)}`,
      validFrom: payload.iat,
      expiresAt: payload.exp,
    };
  }

  generateBatch(params: { kioskCode: string; kioskSessionId: string; requestedBatchSeconds?: number }): QrBatch {
    const now = new Date();
    const rotateEverySeconds = this.rotateSeconds;
    const maxBatchSeconds = this.maxBatchSeconds;
    const requested =
      params.requestedBatchSeconds && params.requestedBatchSeconds > 0 ? params.requestedBatchSeconds : maxBatchSeconds;
    const batchSeconds = Math.min(Math.max(requested, rotateEverySeconds), maxBatchSeconds);
    const tokenCount = Math.ceil(batchSeconds / rotateEverySeconds) + 1;
    const rotateMs = rotateEverySeconds * MS_PER_SECOND;
    const firstSeq = Math.floor(now.getTime() / rotateMs);

    const tokens = Array.from({ length: tokenCount }, (_unused, index) => {
      const seq = firstSeq + index;
      const validFrom = new Date(seq * rotateMs);

      return this.generateToken({
        kioskCode: params.kioskCode,
        kioskSessionId: params.kioskSessionId,
        validFrom,
        seq,
      });
    });

    return {
      kioskSessionId: params.kioskSessionId,
      kioskCode: params.kioskCode,
      serverNow: now.toISOString(),
      rotateEverySeconds,
      ttlSeconds: this.ttlSeconds,
      tokens,
    };
  }

  verify(token: string, options: VerifyQrTokenOptions = {}): QrTokenPayload {
    const parts = token.split('.');

    if (parts.length !== 3) {
      throw new ApiError(400, 'QR_INVALID', 'El código QR no tiene una firma válida.');
    }

    const [encodedHeader, encodedPayload, signature] = parts as [string, string, string];
    const header = parseBase64UrlJson<{ alg?: string; typ?: string } | null>(encodedHeader);

    if (header?.alg !== 'HS256' || header?.typ !== 'JWT') {
      throw new ApiError(400, 'QR_INVALID', 'El encabezado del código QR no es válido.');
    }

    if (!safeEqualString(signature, this.sign(`${encodedHeader}.${encodedPayload}`))) {
      throw new ApiError(400, 'QR_INVALID', 'El código QR fue alterado o no pertenece a XRLAB.');
    }

    const payload = parseBase64UrlJson<QrTokenPayload | null>(encodedPayload);

    if (!isValidPayloadShape(payload)) {
      throw new ApiError(400, 'QR_INVALID', 'El token QR no contiene los datos requeridos.');
    }

    const issuedAtMs = new Date(payload.iat).getTime();
    const expiresAtMs = new Date(payload.exp).getTime();

    if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs)) {
      throw new ApiError(400, 'QR_INVALID', 'Las fechas del código QR no son válidas.');
    }

    if (expiresAtMs <= issuedAtMs) {
      throw new ApiError(400, 'QR_INVALID', 'La expiración del código QR no es coherente.');
    }

    const nowMs = Date.now();

    if (issuedAtMs - CLOCK_SKEW_MS > nowMs && !options.allowNotYetValid) {
      throw new ApiError(400, 'QR_NOT_YET_VALID', 'El código QR todavía no está vigente.');
    }

    if (expiresAtMs + CLOCK_SKEW_MS < nowMs && !options.allowExpired) {
      throw new ApiError(400, 'QR_EXPIRED', 'El código QR expiró. Escanee el código actual.');
    }

    return payload;
  }
}
