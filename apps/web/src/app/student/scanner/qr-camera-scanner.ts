import { inject, Injectable, signal } from '@angular/core';
import type {
  DeviceErrorContext,
  DeviceVideoSettings,
} from '../../core/models/device-error.models';
import { type QrDetector, SCANNER_PLATFORM, type ZxingError } from './scanner-platform';

/** Si a los 20 s con la cámara abierta no se leyó nada, se le sugiere al estudiante acercarse o cambiar de cámara. */
export const DECODE_WATCHDOG_MS = 20_000;
/** El mismo QR sigue frente a la cámara: no se vuelve a avisar hasta pasado este tiempo. */
export const TOKEN_REPEAT_COOLDOWN_MS = 4_000;
/** Fallas seguidas del lector nativo antes de pasarse a zxing (una sola puede ser un cuadro que aún no carga). */
export const NATIVE_FAILURES_BEFORE_FALLBACK = 3;
const NATIVE_SCAN_INTERVAL_MS = 200;
const HAVE_CURRENT_DATA = 2;
const ZXING_RESTARTS = 1;
/** Errores de zxing que solo significan "no hay QR en este cuadro": el bucle sigue solo. */
const ZXING_RECOVERABLE = new Set(['NotFoundException', 'ChecksumException', 'FormatException']);

/** Error al abrir la cámara, con el momento en que falló (para la telemetría y el mensaje). */
export class ScannerStartError extends Error {
  constructor(
    readonly context: DeviceErrorContext,
    override readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : 'No se pudo abrir la cámara.');
    this.name = 'ScannerStartError';
  }
}

export interface ScannerCallbacks {
  onToken(token: string): void;
  /** La cámara está abierta pero no lee ningún QR (foco, distancia o cámara equivocada). */
  onSlowDecode?(): void;
  /** El lector de QR falló de una forma que no es "no hay QR en este cuadro". */
  onDecoderError?(error: unknown): void;
}

const PREFERRED_VIDEO: MediaTrackConstraints = {
  facingMode: { ideal: 'environment' },
  width: { ideal: 1280 },
  height: { ideal: 720 },
};

/**
 * Cámara + lectura del QR, compatible con Chrome, Safari (iOS y macOS), Firefox, Edge y Samsung Internet.
 *
 * Primero pide la cámara trasera con `facingMode` (sin enumerar antes: en iOS la lista viene vacía hasta dar
 * permiso), la muestra con `muted`/`playsInline` como exige Safari y lee con el `BarcodeDetector` nativo si
 * existe; si no, con zxing.
 */
@Injectable()
export class QrCameraScanner {
  private readonly platform = inject(SCANNER_PLATFORM);

  readonly cameras = signal<ReadonlyArray<{ deviceId: string; label: string }>>([]);
  readonly activeDeviceId = signal<string | null>(null);

  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private zxingControls: { stop(): void } | null = null;
  private callbacks: ScannerCallbacks | null = null;
  private lastToken: { value: string; at: number } | null = null;
  /** Cada `start`/`stop` invalida los bucles y promesas de la corrida anterior. */
  private run = 0;

  get isRunning(): boolean {
    return this.stream !== null;
  }

  /**
   * Abre la cámara y empieza a leer. Devuelve `false` si otra llamada a `start`/`stop` la reemplazó mientras
   * esperaba (por ejemplo, el estudiante salió de la página): en ese caso la cámara de esta corrida ya se cerró.
   */
  async start(
    video: HTMLVideoElement,
    callbacks: ScannerCallbacks,
    deviceId?: string,
  ): Promise<boolean> {
    this.stop();

    const run = ++this.run;
    const stream = await this.openStream(deviceId);

    if (run !== this.run) {
      stopTracks(stream);
      return false;
    }

    this.stream = stream;
    this.video = video;
    this.callbacks = callbacks;
    this.activeDeviceId.set(stream.getVideoTracks()[0]?.getSettings().deviceId ?? deviceId ?? null);

    if (!(await this.attach(video, stream, run))) {
      return false;
    }

    void this.refreshCameras();
    void this.enableContinuousFocus(stream);
    await this.startDecoding(video, run);

    if (run !== this.run) {
      return false;
    }

    this.armWatchdog(run);
    return true;
  }

  /** Pasa a la siguiente cámara de la lista (útil en teléfonos con varias cámaras traseras). */
  async switchCamera(video: HTMLVideoElement): Promise<boolean> {
    const callbacks = this.callbacks;
    const cameras = this.cameras();

    if (!callbacks || cameras.length < 2) {
      return this.isRunning;
    }

    const current = cameras.findIndex((camera) => camera.deviceId === this.activeDeviceId());
    const next = cameras[(current + 1) % cameras.length]!;

    try {
      return await this.start(video, callbacks, next.deviceId);
    } catch (error) {
      throw error instanceof ScannerStartError
        ? new ScannerStartError('CAMERA_SWITCH', error.cause)
        : error;
    }
  }

  stop(): void {
    this.run++;
    this.clearTimers();
    this.zxingControls?.stop();
    this.zxingControls = null;
    this.lastToken = null;
    this.activeDeviceId.set(null);

    if (this.stream) {
      stopTracks(this.stream);
      this.stream = null;
    }

    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }

    this.callbacks = null;
  }

  /** Datos de la cámara abierta, para acompañar un reporte de error. */
  videoSettings(): DeviceVideoSettings | undefined {
    const settings = this.stream?.getVideoTracks()[0]?.getSettings();

    if (!settings) {
      return undefined;
    }

    return {
      width: settings.width,
      height: settings.height,
      facingMode: settings.facingMode,
      frameRate: settings.frameRate,
    };
  }

  activeCameraLabel(): string | undefined {
    return this.stream?.getVideoTracks()[0]?.label || undefined;
  }

  private async openStream(deviceId?: string): Promise<MediaStream> {
    const video: MediaTrackConstraints = deviceId
      ? { deviceId: { exact: deviceId } }
      : PREFERRED_VIDEO;

    try {
      return await this.platform.getUserMedia({ audio: false, video });
    } catch (error) {
      // Con una cámara elegida no se cae a "cualquier cámara": devolvería la misma y el cambio no haría nada.
      if (
        !deviceId &&
        (isNamed(error, 'OverconstrainedError') || isNamed(error, 'ConstraintNotSatisfiedError'))
      ) {
        return this.openAnyCamera();
      }

      throw new ScannerStartError('CAMERA_START', error);
    }
  }

  private async openAnyCamera(): Promise<MediaStream> {
    try {
      return await this.platform.getUserMedia({ audio: false, video: true });
    } catch (error) {
      throw new ScannerStartError('CAMERA_START', error);
    }
  }

  /**
   * Safari exige la propiedad `muted` (no solo el atributo) y `playsinline` para reproducir sin pantalla completa.
   * Devuelve `false` si otra corrida la reemplazó mientras `play()` esperaba (su rechazo no es un error real).
   */
  private async attach(
    video: HTMLVideoElement,
    stream: MediaStream,
    run: number,
  ): Promise<boolean> {
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('muted', '');
    video.srcObject = stream;

    try {
      await video.play();
      return run === this.run;
    } catch (error) {
      if (run !== this.run) {
        return false;
      }

      this.stop();
      throw new ScannerStartError('CAMERA_PLAY', error);
    }
  }

  private async startDecoding(video: HTMLVideoElement, run: number): Promise<void> {
    const detector = await this.platform.createNativeDetector();

    if (run !== this.run) {
      return;
    }

    if (detector) {
      this.scanWithNativeDetector(detector, video, run);
      return;
    }

    await this.startZxing(video, run, ZXING_RESTARTS);
  }

  private scanWithNativeDetector(detector: QrDetector, video: HTMLVideoElement, run: number): void {
    let failures = 0;

    const tick = async (): Promise<void> => {
      if (run !== this.run) {
        return;
      }

      if (video.readyState >= HAVE_CURRENT_DATA) {
        let token: string | undefined;

        try {
          token = (await detector.detect(video))[0]?.rawValue;
          failures = 0;
        } catch (error) {
          failures++;

          if (failures >= NATIVE_FAILURES_BEFORE_FALLBACK) {
            // El lector nativo no funciona en este navegador: se sigue con zxing en vez de dejar la cámara sin leer.
            this.callbacks?.onDecoderError?.(error);
            await this.startZxing(video, run, ZXING_RESTARTS);
            return;
          }
        }

        this.emit(token, run);
      }

      if (run === this.run) {
        this.loopTimer = setTimeout(() => void tick(), NATIVE_SCAN_INTERVAL_MS);
      }
    };

    void tick();
  }

  /** Arranca zxing; si su bucle se detiene por un error grave, lo reporta y lo reinicia (una vez). */
  private async startZxing(
    video: HTMLVideoElement,
    run: number,
    restartsLeft: number,
  ): Promise<void> {
    if (run !== this.run) {
      return;
    }

    try {
      const controls = await this.platform
        .createZxingReader()
        .decodeFromVideoElement(video, (result, error) => {
          if (result) {
            this.emit(result.getText(), run);
            return;
          }

          if (error && !isRecoverableZxingError(error)) {
            this.callbacks?.onDecoderError?.(error);

            if (restartsLeft > 0) {
              void this.startZxing(video, run, restartsLeft - 1);
            }
          }
        });

      if (run !== this.run) {
        controls.stop();
        return;
      }

      this.zxingControls = controls;
    } catch (error) {
      if (run === this.run) {
        this.callbacks?.onDecoderError?.(error);
      }
    }
  }

  private emit(token: string | undefined, run: number): void {
    if (!token || run !== this.run) {
      return;
    }

    const now = Date.now();

    if (this.lastToken?.value === token && now - this.lastToken.at < TOKEN_REPEAT_COOLDOWN_MS) {
      return;
    }

    this.lastToken = { value: token, at: now };
    this.clearWatchdog();
    this.callbacks?.onToken(token);
  }

  private armWatchdog(run: number): void {
    this.watchdogTimer = setTimeout(() => {
      if (run === this.run) {
        this.callbacks?.onSlowDecode?.();
      }
    }, DECODE_WATCHDOG_MS);
  }

  /** Con permiso ya concedido, la lista de cámaras trae nombres y sirve para "Cambiar cámara". */
  private async refreshCameras(): Promise<void> {
    try {
      const devices = await this.platform.enumerateDevices();
      const cameras = devices
        .filter((device) => device.kind === 'videoinput' && device.deviceId)
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Cámara ${index + 1}`,
        }));

      this.cameras.set(cameras);
    } catch {
      // Sin la lista solo se pierde el botón "Cambiar cámara"; la cámara abierta sigue funcionando.
      this.cameras.set([]);
    }
  }

  /** Enfoque continuo donde el navegador lo permite (ayuda a leer QR de cerca en Android). */
  private async enableContinuousFocus(stream: MediaStream): Promise<void> {
    const track = stream.getVideoTracks()[0];

    try {
      await track?.applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      });
    } catch {
      // No todos los navegadores aceptan focusMode; la cámara funciona igual con su enfoque por defecto.
    }
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearWatchdog();

    if (this.loopTimer !== null) {
      clearTimeout(this.loopTimer);
      this.loopTimer = null;
    }
  }
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop());
}

function isNamed(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === name;
}

function isRecoverableZxingError(error: ZxingError): boolean {
  return ZXING_RECOVERABLE.has(error.getKind?.() ?? '');
}
