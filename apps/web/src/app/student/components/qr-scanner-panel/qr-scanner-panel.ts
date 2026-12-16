import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Camera, ImageUp, SwitchCamera } from 'lucide-angular';
import {
  type DeviceErrorExtras,
  DeviceErrorReporterService,
} from '../../../core/services/device-error-reporter.service';
import { Alert, Icon } from '../../../shared/ui';
import { detectScannerSupport } from '../../scanner/browser-support';
import { classifyCameraError } from '../../scanner/camera-errors';
import {
  QrCameraScanner,
  type ScannerCallbacks,
  ScannerStartError,
} from '../../scanner/qr-camera-scanner';
import { decodeQrFromImage } from '../../scanner/qr-image-decoder';
import { SCANNER_PLATFORM } from '../../scanner/scanner-platform';

const SLOW_DECODE_HINT =
  'No logramos leer el QR. Acerca o aleja el teléfono, evita reflejos en la pantalla del kiosko o prueba «Cambiar cámara».';

/** Cámara para escanear el QR del kiosko, con respaldo para leerlo desde una foto. */
@Component({
  selector: 'app-qr-scanner-panel',
  imports: [Alert, Icon],
  templateUrl: './qr-scanner-panel.html',
  styleUrl: './qr-scanner-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [QrCameraScanner],
})
export class QrScannerPanel {
  /** El padre está validando un token: se muestra "Validando QR…" y se bloquean los botones. */
  readonly busy = input(false);
  readonly tokenScanned = output<string>();

  readonly icons = { camera: Camera, photo: ImageUp, switchCamera: SwitchCamera };

  private readonly scanner = inject(QrCameraScanner);
  private readonly platform = inject(SCANNER_PLATFORM);
  private readonly reporter = inject(DeviceErrorReporterService);
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('videoPreview');

  readonly support = detectScannerSupport(this.platform.environment());
  readonly cameras = this.scanner.cameras;
  readonly active = signal(false);
  readonly starting = signal(false);
  readonly readingPhoto = signal(false);
  readonly error = signal<string | null>(null);
  readonly hint = signal<string | null>(null);

  constructor() {
    const onVisibility = (): void => {
      // iOS corta la cámara al cambiar de app; al volver hay que activarla de nuevo.
      if (document.visibilityState === 'hidden' && (this.active() || this.starting())) {
        this.stop();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisibility);
      this.scanner.stop();
    });

    if (!this.support.canUseCamera) {
      this.reporter.report('UNSUPPORTED_BROWSER', { name: this.support.issue ?? 'UNSUPPORTED' });
    }
  }

  async start(): Promise<void> {
    if (this.active() || this.starting() || this.busy()) {
      return;
    }

    this.error.set(null);
    this.hint.set(null);
    this.starting.set(true);

    try {
      this.active.set(await this.scanner.start(this.video().nativeElement, this.callbacks()));
    } catch (error) {
      this.handleCameraError(error);
    } finally {
      this.starting.set(false);
    }
  }

  async switchCamera(): Promise<void> {
    if (this.starting()) {
      return;
    }

    this.hint.set(null);
    this.starting.set(true);

    try {
      this.active.set(await this.scanner.switchCamera(this.video().nativeElement));
    } catch (error) {
      this.handleCameraError(error);
    } finally {
      this.starting.set(false);
    }
  }

  stop(): void {
    this.scanner.stop();
    this.active.set(false);
    this.starting.set(false);
    this.hint.set(null);
  }

  async readPhoto(event: Event): Promise<void> {
    const inputElement = event.target as HTMLInputElement;
    const file = inputElement.files?.[0];
    inputElement.value = '';

    if (!file || this.busy()) {
      return;
    }

    this.error.set(null);
    this.readingPhoto.set(true);

    try {
      this.tokenScanned.emit(await decodeQrFromImage(file, this.platform));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No pudimos leer la foto.');
      this.reporter.report('IMAGE_DECODE', error);
    } finally {
      this.readingPhoto.set(false);
    }
  }

  private callbacks(): ScannerCallbacks {
    return {
      onToken: (token) => this.onToken(token),
      onSlowDecode: () => this.onSlowDecode(),
      onDecoderError: (error) => this.reporter.report('QR_DECODER', error, this.cameraDetails()),
    };
  }

  private onToken(token: string): void {
    // Mientras el padre valida un QR, los siguientes cuadros con el mismo QR no se envían otra vez.
    if (this.busy()) {
      return;
    }

    this.hint.set(null);
    this.tokenScanned.emit(token);
  }

  private cameraDetails(): DeviceErrorExtras {
    return {
      cameraLabel: this.scanner.activeCameraLabel(),
      cameraCount: this.cameras().length,
      videoSettings: this.scanner.videoSettings(),
    };
  }

  private onSlowDecode(): void {
    this.hint.set(SLOW_DECODE_HINT);
    this.reporter.report('QR_DECODE_TIMEOUT', { name: 'QR_DECODE_TIMEOUT' }, this.cameraDetails());
  }

  private handleCameraError(error: unknown): void {
    const context = error instanceof ScannerStartError ? error.context : 'CAMERA_START';
    const cause = error instanceof ScannerStartError ? error.cause : error;
    const info = classifyCameraError(
      context === 'CAMERA_PLAY' ? { name: 'PLAY_BLOCKED' } : cause,
      this.support.isIOS,
    );

    this.stop();
    this.error.set(info.userMessage);
    this.reporter.report(context, cause, { cameraCount: this.cameras().length });
  }
}
