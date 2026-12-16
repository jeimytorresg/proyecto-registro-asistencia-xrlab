/** Causa de una falla de cámara, ya traducida a lo que el estudiante puede hacer. */
export type CameraErrorCode =
  | 'PERMISSION_DENIED'
  | 'NO_CAMERA'
  | 'CAMERA_BUSY'
  | 'CONSTRAINTS'
  | 'INSECURE_CONTEXT'
  | 'ABORTED'
  | 'UNSUPPORTED'
  | 'PLAY_BLOCKED'
  | 'UNKNOWN';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  /** Nombre original del error (para la telemetría). */
  name: string;
  userMessage: string;
}

const NAME_TO_CODE: Readonly<Record<string, CameraErrorCode>> = {
  NotAllowedError: 'PERMISSION_DENIED',
  PermissionDeniedError: 'PERMISSION_DENIED',
  NotFoundError: 'NO_CAMERA',
  DevicesNotFoundError: 'NO_CAMERA',
  NotReadableError: 'CAMERA_BUSY',
  TrackStartError: 'CAMERA_BUSY',
  OverconstrainedError: 'CONSTRAINTS',
  ConstraintNotSatisfiedError: 'CONSTRAINTS',
  SecurityError: 'INSECURE_CONTEXT',
  AbortError: 'ABORTED',
  TypeError: 'UNSUPPORTED',
  PLAY_BLOCKED: 'PLAY_BLOCKED',
};

const PHOTO_HINT = 'También puedes tocar «Leer desde una foto».';

function permissionMessage(isIOS: boolean): string {
  const how = isIOS
    ? 'En iPhone: Ajustes → Safari → Cámara → Permitir, y vuelve a cargar la página.'
    : 'Toca el candado junto a la dirección de la página → Permisos → Cámara → Permitir, y vuelve a cargar la página.';

  return `No diste permiso para usar la cámara. ${how}`;
}

const MESSAGES: Readonly<Record<Exclude<CameraErrorCode, 'PERMISSION_DENIED'>, string>> = {
  NO_CAMERA: `No encontramos una cámara en este dispositivo. ${PHOTO_HINT}`,
  CAMERA_BUSY: `Otra app está usando la cámara. Ciérrala (por ejemplo, la cámara o una videollamada) y vuelve a intentar. ${PHOTO_HINT}`,
  CONSTRAINTS: `Tu cámara no acepta la configuración pedida. Vuelve a intentar. ${PHOTO_HINT}`,
  INSECURE_CONTEXT:
    'El navegador bloqueó la cámara porque la página no se abrió de forma segura. Ábrela con https://.',
  ABORTED: 'La cámara se cerró antes de tiempo. Vuelve a intentar.',
  UNSUPPORTED: `Este navegador no permite usar la cámara. Abre XRLAB en Chrome o Safari. ${PHOTO_HINT}`,
  PLAY_BLOCKED: 'El navegador no dejó mostrar la cámara. Toca «Activar cámara» otra vez.',
  UNKNOWN: `No pudimos abrir la cámara. Vuelve a intentar. ${PHOTO_HINT}`,
};

function errorName(error: unknown): string {
  if (error === false) {
    // zxing rechaza con `false` cuando el video no llega a reproducirse.
    return 'PLAY_BLOCKED';
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    typeof error.name === 'string'
  ) {
    return error.name;
  }

  return 'Error';
}

/** Clasifica cualquier error de `getUserMedia`/`play()`/zxing y arma el mensaje para la pantalla. */
export function classifyCameraError(error: unknown, isIOS = false): CameraErrorInfo {
  const name = errorName(error);
  const code = NAME_TO_CODE[name] ?? 'UNKNOWN';
  const userMessage = code === 'PERMISSION_DENIED' ? permissionMessage(isIOS) : MESSAGES[code];

  return { code, name, userMessage };
}
