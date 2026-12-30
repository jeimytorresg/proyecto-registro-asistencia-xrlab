import type { QrBatchToken } from '../core/models/kiosk.models';
import {
  RETRY_MAX_DELAY_MS,
  estimateServerOffsetMs,
  needsNextBatch,
  pickTokenForWindow,
  retryDelayMs,
  windowProgress,
} from './qr-rotation';

const ROTATE_MS = 10_000;
const TTL_MS = 30_000;
const GRID_START_MS = Date.parse('2026-12-16T22:00:00.000Z');

const tokenAt = (seq: number, batch = 'a'): QrBatchToken => {
  const validFromMs = seq * ROTATE_MS;

  return {
    seq,
    jti: `${batch}-${seq}`,
    token: `token-${batch}-${seq}`,
    validFrom: new Date(validFromMs).toISOString(),
    expiresAt: new Date(validFromMs + TTL_MS).toISOString(),
  };
};

const batchFrom = (firstSeq: number, count: number, batch = 'a'): QrBatchToken[] =>
  Array.from({ length: count }, (_unused, index) => tokenAt(firstSeq + index, batch));

const FIRST_SEQ = GRID_START_MS / ROTATE_MS;

describe('qr-rotation', () => {
  describe('estimateServerOffsetMs', () => {
    it('mide cuánto va atrasado el reloj del kiosko respecto al servidor', () => {
      const serverNow = new Date(GRID_START_MS + 10_000).toISOString();

      expect(estimateServerOffsetMs(serverNow, GRID_START_MS - 400, GRID_START_MS + 400)).toBe(
        10_000,
      );
    });

    it('mide cuánto va adelantado el reloj del kiosko', () => {
      const serverNow = new Date(GRID_START_MS).toISOString();

      expect(estimateServerOffsetMs(serverNow, GRID_START_MS + 5_000, GRID_START_MS + 5_000)).toBe(
        -5_000,
      );
    });

    it('no corrige nada si el servidor manda una hora ilegible', () => {
      expect(estimateServerOffsetMs('no-es-fecha', GRID_START_MS, GRID_START_MS + 300)).toBe(0);
    });
  });

  describe('pickTokenForWindow', () => {
    it('muestra el token de la ventana actual de la grilla', () => {
      const tokens = batchFrom(FIRST_SEQ, 7);

      expect(pickTokenForWindow(tokens, GRID_START_MS + 23_500, ROTATE_MS, null)?.seq).toBe(
        FIRST_SEQ + 2,
      );
    });

    it('mantiene el QR mostrado cuando llega un lote nuevo dentro de la misma ventana', () => {
      const displayed = tokenAt(FIRST_SEQ + 4, 'viejo');
      const fresh = batchFrom(FIRST_SEQ + 4, 7, 'nuevo');

      expect(pickTokenForWindow(fresh, GRID_START_MS + 44_000, ROTATE_MS, displayed)).toBe(
        displayed,
      );
    });

    it('pasa al token del lote nuevo cuando empieza la ventana siguiente', () => {
      const displayed = tokenAt(FIRST_SEQ + 4, 'viejo');
      const fresh = batchFrom(FIRST_SEQ + 4, 7, 'nuevo');

      expect(pickTokenForWindow(fresh, GRID_START_MS + 50_000, ROTATE_MS, displayed)?.jti).toBe(
        `nuevo-${FIRST_SEQ + 5}`,
      );
    });

    it('nunca muestra un token que todavía no empieza', () => {
      const futureOnly = batchFrom(FIRST_SEQ + 3, 4);

      expect(pickTokenForWindow(futureOnly, GRID_START_MS + 12_000, ROTATE_MS, null)).toBeNull();
    });

    it('si no hay token para la ventana usa el más reciente que siga vigente', () => {
      const tokens = batchFrom(FIRST_SEQ, 2);

      expect(pickTokenForWindow(tokens, GRID_START_MS + 25_000, ROTATE_MS, null)?.seq).toBe(
        FIRST_SEQ + 1,
      );
    });

    it('devuelve null cuando todos los tokens vencieron', () => {
      const tokens = batchFrom(FIRST_SEQ, 2);

      expect(pickTokenForWindow(tokens, GRID_START_MS + 60_000, ROTATE_MS, null)).toBeNull();
    });
  });

  describe('needsNextBatch', () => {
    it('no pide otro lote mientras queden más de dos ventanas por delante', () => {
      const tokens = batchFrom(FIRST_SEQ, 7);

      expect(needsNextBatch(tokens, GRID_START_MS + 39_000, ROTATE_MS)).toBe(false);
    });

    it('pide el siguiente lote con dos ventanas de anticipación, antes de que se acabe el actual', () => {
      const tokens = batchFrom(FIRST_SEQ, 7);

      expect(needsNextBatch(tokens, GRID_START_MS + 41_000, ROTATE_MS)).toBe(true);
    });

    it('pide un lote cuando no hay ninguno', () => {
      expect(needsNextBatch([], GRID_START_MS, ROTATE_MS)).toBe(true);
    });
  });

  describe('retryDelayMs', () => {
    it('espera el doble tras cada fallo seguido', () => {
      expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([2_000, 4_000, 8_000, 16_000]);
    });

    it('no espera más del máximo', () => {
      expect(retryDelayMs(20)).toBe(RETRY_MAX_DELAY_MS);
    });
  });

  describe('simulación del kiosko contra un servidor con ventanas alineadas', () => {
    const TICK_MS = 250;
    const BATCH_TOKENS = 7;
    const SIMULATED_MS = 10 * 60_000;

    interface SimulationResult {
      blankTicks: number;
      requests: number;
      shownDurationsMs: number[];
      invalidWhenShown: number;
    }

    const simulateKiosk = (kioskClockOffsetMs: number, latencyMs: number): SimulationResult => {
      let serverMs = GRID_START_MS + 3_700;
      let batchCounter = 0;
      let tokens: QrBatchToken[] = [];
      let serverOffsetMs = 0;
      let pending: {
        arrivesAtServerMs: number;
        requestStartedAtKioskMs: number;
        tokens: QrBatchToken[];
        serverNow: string;
      } | null = null;
      let nextAttemptAtKioskMs = 0;
      let displayed: QrBatchToken | null = null;
      let displayedSinceMs = 0;
      const result: SimulationResult = {
        blankTicks: 0,
        requests: 0,
        shownDurationsMs: [],
        invalidWhenShown: 0,
      };
      const kioskNow = () => serverMs + kioskClockOffsetMs;

      const endAt = serverMs + SIMULATED_MS;
      for (; serverMs < endAt; serverMs += TICK_MS) {
        if (pending && serverMs >= pending.arrivesAtServerMs) {
          serverOffsetMs = estimateServerOffsetMs(
            pending.serverNow,
            pending.requestStartedAtKioskMs,
            kioskNow(),
          );
          tokens = pending.tokens;
          nextAttemptAtKioskMs = kioskNow() + ROTATE_MS;
          pending = null;
        }

        if (
          !pending &&
          kioskNow() >= nextAttemptAtKioskMs &&
          needsNextBatch(tokens, kioskNow() + serverOffsetMs, ROTATE_MS)
        ) {
          const generatedAtMs = serverMs + latencyMs / 2;
          batchCounter += 1;
          result.requests += 1;
          pending = {
            arrivesAtServerMs: serverMs + latencyMs,
            requestStartedAtKioskMs: kioskNow(),
            tokens: batchFrom(
              Math.floor(generatedAtMs / ROTATE_MS),
              BATCH_TOKENS,
              `lote-${batchCounter}`,
            ),
            serverNow: new Date(generatedAtMs).toISOString(),
          };
        }

        const picked = pickTokenForWindow(
          tokens,
          kioskNow() + serverOffsetMs,
          ROTATE_MS,
          displayed,
        );

        if (tokens.length > 0 && !picked) {
          result.blankTicks += 1;
        }

        if (picked && picked !== displayed) {
          if (displayed) {
            result.shownDurationsMs.push(serverMs - displayedSinceMs);
          }
          if (
            Date.parse(picked.validFrom) > serverMs ||
            Date.parse(picked.expiresAt) <= serverMs + ROTATE_MS
          ) {
            result.invalidWhenShown += 1;
          }
          displayed = picked;
          displayedSinceMs = serverMs;
        }
      }

      return result;
    };

    it.each([
      ['reloj del kiosko atrasado 10 s', -10_000, 700],
      ['reloj del kiosko adelantado 10 s', 10_000, 700],
      ['servidor lento (8 s por lote)', 0, 8_000],
    ])(
      '%s: el QR cambia cada 10 s sin pausas y sin hacer ráfagas de pedidos',
      (_label, offsetMs, latencyMs) => {
        const result = simulateKiosk(offsetMs, latencyMs);
        const steadyDurations = result.shownDurationsMs.slice(1);

        expect(result.blankTicks).toBe(0);
        expect(result.invalidWhenShown).toBe(0);
        expect(
          steadyDurations.every((durationMs) => Math.abs(durationMs - ROTATE_MS) <= 2 * TICK_MS),
        ).toBe(true);
        expect(result.requests).toBeLessThanOrEqual(20);
      },
    );
  });

  describe('windowProgress', () => {
    it('dice cuánto lleva la ventana y cuántos segundos le quedan', () => {
      expect(windowProgress(GRID_START_MS + 23_500, ROTATE_MS)).toEqual({
        elapsedMs: 3_500,
        secondsLeft: 7,
      });
    });

    it('al empezar una ventana quedan los segundos completos', () => {
      expect(windowProgress(GRID_START_MS + 30_000, ROTATE_MS)).toEqual({
        elapsedMs: 0,
        secondsLeft: 10,
      });
    });
  });
});
