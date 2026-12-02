/** Momento del flujo de escaneo en que falló la cámara o la lectura del QR. */
export type DeviceErrorContext =
  | 'CAMERA_START'
  | 'CAMERA_PLAY'
  | 'CAMERA_SWITCH'
  | 'QR_DECODER'
  | 'QR_DECODE_TIMEOUT'
  | 'IMAGE_DECODE'
  | 'UNSUPPORTED_BROWSER';

export type CameraPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface DeviceVideoSettings {
  width?: number;
  height?: number;
  facingMode?: string;
  frameRate?: number;
}

/** Lo que el navegador sabe de sí mismo; sirve para entender por qué falla en ciertos celulares. */
export interface DeviceClientInfo {
  userAgent: string;
  platform?: string;
  language?: string;
  timezone?: string;
  secureContext: boolean;
  standalone: boolean;
  hasMediaDevices: boolean;
  hasBarcodeDetector: boolean;
  inAppBrowser: boolean;
  permissionState?: CameraPermissionState;
  cameraLabel?: string;
  cameraCount?: number;
  videoSettings?: DeviceVideoSettings;
}

export interface DeviceErrorReport {
  context: DeviceErrorContext;
  errorName: string;
  errorMessage?: string;
  occurredAt: string;
  client: DeviceClientInfo;
}

export interface DeviceErrorRow {
  id: string;
  studentEmail: string | null;
  studentName: string | null;
  context: DeviceErrorContext;
  errorName: string;
  errorMessage: string | null;
  browserFamily: string;
  userAgent: string | null;
  platform: string | null;
  details: Record<string, unknown>;
  occurredAt: string;
  createdAt: string;
}

export interface DeviceErrorSummaryRow {
  errorName: string;
  context: DeviceErrorContext;
  browserFamily: string;
  count: number;
  lastAt: string;
}

export interface DeviceErrorListResult {
  rows: DeviceErrorRow[];
  total: number;
  limit: number;
  offset: number;
}
