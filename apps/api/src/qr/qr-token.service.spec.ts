import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { ApiError } from '../common/api-error';
import { QrTokenService } from './qr-token.service';

const CONFIG: Record<string, string | number> = {
  QR_SIGNING_KEY: 'k'.repeat(40),
  QR_TOKEN_TTL_SECONDS: 15,
  QR_ROTATE_SECONDS: 10,
  QR_BATCH_SECONDS: 60,
};

const buildService = (overrides: Record<string, string | number> = {}): QrTokenService => {
  const values = { ...CONFIG, ...overrides };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService<Env, true>;

  return new QrTokenService(config);
};

const NOW = new Date('2026-11-24T15:00:00.000Z');
const SECOND_MS = 1000;
const params = { kioskCode: 'XR-KIOSK-01', kioskSessionId: 'session-1', seq: 7 };

const codeOf = (action: () => unknown): string | undefined => {
  try {
    action();
  } catch (error) {
    return error instanceof ApiError ? error.code : 'OTHER';
  }

  return undefined;
};

describe('QrTokenService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('generateToken / verify', () => {
    it('genera un token que verify acepta y devuelve el payload', () => {
      const service = buildService();
      const signed = service.generateToken({ ...params, validFrom: NOW });

      const payload = service.verify(signed.token);

      expect(payload).toMatchObject({ v: 1, kioskId: 'XR-KIOSK-01', kioskSessionId: 'session-1', seq: 7, jti: signed.jti });
      expect(signed.expiresAt).toBe(new Date(NOW.getTime() + 15 * SECOND_MS).toISOString());
    });

    it('rechaza un token firmado con otra clave', () => {
      const token = buildService({ QR_SIGNING_KEY: 'z'.repeat(40) }).generateToken({ ...params, validFrom: NOW }).token;

      expect(codeOf(() => buildService().verify(token))).toBe('QR_INVALID');
    });

    it('rechaza un payload alterado aunque conserve la firma', () => {
      const service = buildService();
      const [header, payload, signature] = service.generateToken({ ...params, validFrom: NOW }).token.split('.');
      const tampered = Buffer.from(
        JSON.stringify({ ...JSON.parse(Buffer.from(payload!, 'base64url').toString()), kioskSessionId: 'otra' }),
      ).toString('base64url');

      expect(codeOf(() => service.verify(`${header}.${tampered}.${signature}`))).toBe('QR_INVALID');
    });

    it.each(['', 'abc', 'a.b', 'a.b.c.d'])('rechaza el formato inválido %p', (token) => {
      expect(codeOf(() => buildService().verify(token))).toBe('QR_INVALID');
    });

    it('rechaza un encabezado con otro algoritmo', () => {
      const service = buildService();
      const [, payload] = service.generateToken({ ...params, validFrom: NOW }).token.split('.');
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');

      expect(codeOf(() => service.verify(`${header}.${payload}.firma`))).toBe('QR_INVALID');
    });
  });

  describe('vigencia', () => {
    it('lanza QR_EXPIRED cuando venció más allá del margen de reloj', () => {
      const service = buildService();
      const token = service.generateToken({ ...params, validFrom: NOW }).token;

      jest.setSystemTime(new Date(NOW.getTime() + (15 + 4) * SECOND_MS));

      expect(codeOf(() => service.verify(token))).toBe('QR_EXPIRED');
    });

    it('acepta un token vencido con allowExpired (se usa en la salida)', () => {
      const service = buildService();
      const token = service.generateToken({ ...params, validFrom: NOW }).token;

      jest.setSystemTime(new Date(NOW.getTime() + 60 * SECOND_MS));

      expect(service.verify(token, { allowExpired: true }).kioskSessionId).toBe('session-1');
    });

    it('lanza QR_NOT_YET_VALID para un token que aún no inicia, salvo allowNotYetValid', () => {
      const service = buildService();
      const token = service.generateToken({ ...params, validFrom: new Date(NOW.getTime() + 30 * SECOND_MS) }).token;

      expect(codeOf(() => service.verify(token))).toBe('QR_NOT_YET_VALID');
      expect(service.verify(token, { allowNotYetValid: true }).seq).toBe(7);
    });

    it('isPayloadExpired respeta el margen de 3 s', () => {
      const service = buildService();
      const payload = service.verify(service.generateToken({ ...params, validFrom: NOW }).token);

      jest.setSystemTime(new Date(NOW.getTime() + (15 + 2) * SECOND_MS));
      expect(service.isPayloadExpired(payload)).toBe(false);

      jest.setSystemTime(new Date(NOW.getTime() + (15 + 4) * SECOND_MS));
      expect(service.isPayloadExpired(payload)).toBe(true);
    });
  });

  describe('generateBatch', () => {
    it('genera tokens consecutivos cada QR_ROTATE_SECONDS cubriendo el lote más uno', () => {
      const batch = buildService().generateBatch({ kioskCode: 'XR-KIOSK-01', kioskSessionId: 'session-1' });

      expect(batch.tokens).toHaveLength(7);
      expect(batch.rotateEverySeconds).toBe(10);
      expect(batch.ttlSeconds).toBe(15);
      expect(batch.serverNow).toBe(NOW.toISOString());
      expect(batch.tokens[1]!.validFrom).toBe(new Date(NOW.getTime() + 10 * SECOND_MS).toISOString());
    });

    it('alinea los tokens a la grilla de rotación aunque el lote se pida a mitad de una ventana', () => {
      const requestedAt = new Date(NOW.getTime() + 4300);
      jest.setSystemTime(requestedAt);
      const rotateMs = 10 * SECOND_MS;

      const batch = buildService().generateBatch({ kioskCode: 'XR-KIOSK-01', kioskSessionId: 'session-1' });

      expect(batch.serverNow).toBe(requestedAt.toISOString());
      expect(batch.tokens[0]!.validFrom).toBe(NOW.toISOString());
      expect(batch.tokens[1]!.validFrom).toBe(new Date(NOW.getTime() + rotateMs).toISOString());
      expect(batch.tokens[0]!.expiresAt).toBe(new Date(NOW.getTime() + 15 * SECOND_MS).toISOString());
      expect(batch.tokens.map((token) => token.seq)).toEqual(
        Array.from({ length: 7 }, (_unused, index) => NOW.getTime() / rotateMs + index),
      );
    });

    it('dos lotes pedidos en momentos distintos comparten las mismas ventanas', () => {
      const service = buildService();
      const base = { kioskCode: 'XR-KIOSK-01', kioskSessionId: 'session-1' };

      jest.setSystemTime(new Date(NOW.getTime() + 2 * SECOND_MS));
      const first = service.generateBatch(base);
      jest.setSystemTime(new Date(NOW.getTime() + 41 * SECOND_MS));
      const second = service.generateBatch(base);

      const firstBySeq = new Map(first.tokens.map((token) => [token.seq, token.validFrom]));
      for (const token of second.tokens.filter((candidate) => firstBySeq.has(candidate.seq))) {
        expect(token.validFrom).toBe(firstBySeq.get(token.seq));
      }
      expect(second.tokens[0]!.seq).toBe(first.tokens[4]!.seq);
    });

    it('respeta batchSeconds pedido y lo limita al máximo configurado', () => {
      const service = buildService();
      const base = { kioskCode: 'XR-KIOSK-01', kioskSessionId: 'session-1' };

      expect(service.generateBatch({ ...base, requestedBatchSeconds: 30 }).tokens).toHaveLength(4);
      expect(service.generateBatch({ ...base, requestedBatchSeconds: 9999 }).tokens).toHaveLength(7);
      expect(service.generateBatch({ ...base, requestedBatchSeconds: 1 }).tokens).toHaveLength(2);
    });

    it('cada token del lote es verificable', () => {
      const service = buildService();
      const batch = service.generateBatch({ kioskCode: 'XR-KIOSK-01', kioskSessionId: 'session-1' });

      for (const signed of batch.tokens) {
        expect(service.verify(signed.token, { allowNotYetValid: true }).jti).toBe(signed.jti);
      }
    });
  });
});
