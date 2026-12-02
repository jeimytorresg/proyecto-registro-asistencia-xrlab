import { InjectionToken } from '@angular/core';
import { BrowserQRCodeReader } from '@zxing/browser';
import { browserEnvironment, type DeviceEnvironment } from '../../core/device/device-info';

/** Lector de QR nativo del navegador (Chrome en Android, macOS y ChromeOS). No está en `lib.dom` de TypeScript. */
export interface QrDetector {
  detect(source: HTMLVideoElement | ImageBitmap): Promise<ReadonlyArray<{ rawValue: string }>>;
}

interface BarcodeDetectorConstructor {
  new (options: { formats: string[] }): QrDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

/** Error de zxing: `getKind()` dice si fue solo "no hay QR en este cuadro" (`NotFoundException`) u otra cosa. */
export interface ZxingError {
  getKind?(): string;
}

/** Lo que el lector de zxing necesita de su API (así se puede simular en los tests). */
export interface ZxingQrReader {
  decodeFromVideoElement(
    video: HTMLVideoElement,
    callback: (result: { getText(): string } | undefined, error?: ZxingError) => void,
  ): Promise<{ stop(): void }>;
  decodeFromImageUrl(url: string): Promise<{ getText(): string }>;
}

/** Acceso al navegador que usa el escáner: cámara, lectores de QR y archivos. */
export interface ScannerPlatform {
  environment(): DeviceEnvironment;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  enumerateDevices(): Promise<MediaDeviceInfo[]>;
  /** Lector nativo si el navegador lo tiene y soporta QR; si no, `null` y se usa zxing. */
  createNativeDetector(): Promise<QrDetector | null>;
  createZxingReader(): ZxingQrReader;
  createImageBitmap(file: Blob): Promise<ImageBitmap>;
  createObjectUrl(file: Blob): string;
  revokeObjectUrl(url: string): void;
}

const ZXING_SCAN_DELAY_MS = 150;

export const browserScannerPlatform: ScannerPlatform = {
  environment: browserEnvironment,
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  enumerateDevices: () => navigator.mediaDevices.enumerateDevices(),
  async createNativeDetector() {
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor })
      .BarcodeDetector;

    if (!Detector) {
      return null;
    }

    try {
      const formats = (await Detector.getSupportedFormats?.()) ?? [];

      return formats.includes('qr_code') ? new Detector({ formats: ['qr_code'] }) : null;
    } catch {
      // Algunos navegadores exponen BarcodeDetector pero fallan al usarlo: se sigue con zxing.
      return null;
    }
  },
  createZxingReader: () =>
    new BrowserQRCodeReader(undefined, {
      delayBetweenScanAttempts: ZXING_SCAN_DELAY_MS,
    }) as unknown as ZxingQrReader,
  createImageBitmap: (file) => createImageBitmap(file),
  createObjectUrl: (file) => URL.createObjectURL(file),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
};

export const SCANNER_PLATFORM = new InjectionToken<ScannerPlatform>('SCANNER_PLATFORM', {
  providedIn: 'root',
  factory: () => browserScannerPlatform,
});
