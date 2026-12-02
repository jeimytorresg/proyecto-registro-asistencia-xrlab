import type { ScannerPlatform } from './scanner-platform';

export class QrNotFoundError extends Error {
  constructor() {
    super(
      'No encontramos un QR en la foto. Toma la foto de cerca, con el QR completo y sin reflejos.',
    );
    this.name = 'QrNotFoundError';
  }
}

/**
 * Lee un QR desde una foto. Es el respaldo para navegadores que no dejan abrir la cámara en vivo
 * (p. ej. dentro de WhatsApp o Instagram): ahí casi siempre sí se puede tomar una foto.
 */
export async function decodeQrFromImage(file: Blob, platform: ScannerPlatform): Promise<string> {
  const nativeResult = await decodeWithNativeDetector(file, platform);

  if (nativeResult) {
    return nativeResult;
  }

  const url = platform.createObjectUrl(file);

  try {
    const text = (await platform.createZxingReader().decodeFromImageUrl(url)).getText();

    if (!text) {
      throw new QrNotFoundError();
    }

    return text;
  } catch (error) {
    throw error instanceof QrNotFoundError ? error : new QrNotFoundError();
  } finally {
    platform.revokeObjectUrl(url);
  }
}

async function decodeWithNativeDetector(
  file: Blob,
  platform: ScannerPlatform,
): Promise<string | null> {
  const detector = await platform.createNativeDetector();

  if (!detector) {
    return null;
  }

  try {
    const bitmap = await platform.createImageBitmap(file);

    try {
      const codes = await detector.detect(bitmap);

      return codes[0]?.rawValue || null;
    } finally {
      bitmap.close();
    }
  } catch {
    // El lector nativo no pudo con la imagen (formato HEIC, por ejemplo): se intenta con zxing.
    return null;
  }
}
