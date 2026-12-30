import type { QrBatchToken } from '../core/models/kiosk.models';

export const PREFETCH_LEAD_WINDOWS = 2;
export const RETRY_BASE_DELAY_MS = 2_000;
export const RETRY_MAX_DELAY_MS = 30_000;
const MS_PER_SECOND = 1_000;

export interface WindowProgress {
  elapsedMs: number;
  secondsLeft: number;
}

export function estimateServerOffsetMs(
  serverNowIso: string,
  requestStartedAtMs: number,
  responseReceivedAtMs: number,
): number {
  const serverNowMs = Date.parse(serverNowIso);

  if (!Number.isFinite(serverNowMs)) {
    return 0;
  }

  return serverNowMs - (requestStartedAtMs + responseReceivedAtMs) / 2;
}

function isUsableAt(token: QrBatchToken, serverNowMs: number): boolean {
  return Date.parse(token.validFrom) <= serverNowMs && Date.parse(token.expiresAt) > serverNowMs;
}

export function pickTokenForWindow(
  tokens: readonly QrBatchToken[],
  serverNowMs: number,
  rotateMs: number,
  displayed: QrBatchToken | null,
): QrBatchToken | null {
  const currentSeq = Math.floor(serverNowMs / rotateMs);

  if (displayed && displayed.seq === currentSeq && isUsableAt(displayed, serverNowMs)) {
    return displayed;
  }

  const usable = tokens.filter((token) => isUsableAt(token, serverNowMs));

  return usable.find((token) => token.seq === currentSeq) ?? usable[usable.length - 1] ?? null;
}

export function needsNextBatch(
  tokens: readonly QrBatchToken[],
  serverNowMs: number,
  rotateMs: number,
): boolean {
  const lastToken = tokens[tokens.length - 1];

  if (!lastToken) {
    return true;
  }

  return Date.parse(lastToken.validFrom) - serverNowMs < PREFETCH_LEAD_WINDOWS * rotateMs;
}

export function retryDelayMs(consecutiveFailures: number): number {
  const doublings = Math.max(0, consecutiveFailures - 1);

  return Math.min(RETRY_BASE_DELAY_MS * 2 ** doublings, RETRY_MAX_DELAY_MS);
}

export function windowProgress(serverNowMs: number, rotateMs: number): WindowProgress {
  const elapsedMs = serverNowMs - Math.floor(serverNowMs / rotateMs) * rotateMs;

  return { elapsedMs, secondsLeft: Math.ceil((rotateMs - elapsedMs) / MS_PER_SECOND) };
}
