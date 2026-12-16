import { vi } from 'vitest';
import type { DeviceEnvironment } from '../../core/device/device-info';
import type { QrDetector, ScannerPlatform, ZxingQrReader } from './scanner-platform';

/** Pista de video simulada, con los datos que devolvería el navegador. */
export function fakeTrack(
  settings: MediaTrackSettings = {},
  label = 'Cámara trasera',
): MediaStreamTrack {
  return {
    label,
    stop: vi.fn(),
    getSettings: () => settings,
    applyConstraints: vi.fn().mockResolvedValue(undefined),
  } as unknown as MediaStreamTrack;
}

export function fakeStream(track: MediaStreamTrack = fakeTrack({ deviceId: 'back' })): MediaStream {
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as unknown as MediaStream;
}

export interface FakeZxing extends ZxingQrReader {
  /** Simula que zxing leyó un QR del video. */
  push(text: string | undefined): void;
  /** Simula un error del bucle de zxing (`NotFoundException` es "no hay QR en este cuadro"). */
  pushError(kind: string): void;
  stop: ReturnType<typeof vi.fn>;
}

export function fakeZxing(imageText: string | Error = 'token-foto'): FakeZxing {
  let callback: Parameters<ZxingQrReader['decodeFromVideoElement']>[1] | null = null;
  const stop = vi.fn();

  return {
    stop,
    push: (text) => callback?.(text === undefined ? undefined : { getText: () => text }),
    pushError: (kind) => callback?.(undefined, { getKind: () => kind }),
    decodeFromVideoElement: vi.fn(async (_video, cb) => {
      callback = cb;
      return { stop };
    }),
    decodeFromImageUrl: vi.fn(async () => {
      if (imageText instanceof Error) {
        throw imageText;
      }

      return { getText: () => imageText };
    }),
  };
}

export interface FakePlatformOptions {
  stream?: MediaStream;
  getUserMedia?: ScannerPlatform['getUserMedia'];
  detector?: QrDetector | null;
  zxing?: FakeZxing;
  devices?: MediaDeviceInfo[];
  environment?: DeviceEnvironment;
}

export function fakePlatform(
  options: FakePlatformOptions = {},
): ScannerPlatform & { zxing: FakeZxing } {
  const zxing = options.zxing ?? fakeZxing();

  return {
    zxing,
    environment: () =>
      options.environment ?? {
        navigator: {
          userAgent: 'Mozilla/5.0 Chrome/131',
          mediaDevices: { getUserMedia: () => undefined },
        },
        window: { isSecureContext: true },
      },
    getUserMedia: options.getUserMedia ?? vi.fn().mockResolvedValue(options.stream ?? fakeStream()),
    enumerateDevices: vi.fn().mockResolvedValue(options.devices ?? []),
    createNativeDetector: vi.fn().mockResolvedValue(options.detector ?? null),
    createZxingReader: () => zxing,
    createImageBitmap: vi.fn().mockResolvedValue({ close: vi.fn() }),
    createObjectUrl: vi.fn().mockReturnValue('blob:foto'),
    revokeObjectUrl: vi.fn(),
  };
}

export function fakeVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'readyState', { value: 4 });
  video.play = vi.fn().mockResolvedValue(undefined);
  return video;
}

export function camera(deviceId: string, label = ''): MediaDeviceInfo {
  return {
    kind: 'videoinput',
    deviceId,
    label,
    groupId: '',
    toJSON: () => ({}),
  } as MediaDeviceInfo;
}
