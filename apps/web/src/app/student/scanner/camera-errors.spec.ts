import { classifyCameraError } from './camera-errors';

describe('classifyCameraError', () => {
  it.each([
    ['NotAllowedError', 'PERMISSION_DENIED'],
    ['NotFoundError', 'NO_CAMERA'],
    ['NotReadableError', 'CAMERA_BUSY'],
    ['OverconstrainedError', 'CONSTRAINTS'],
    ['SecurityError', 'INSECURE_CONTEXT'],
    ['AbortError', 'ABORTED'],
    ['TypeError', 'UNSUPPORTED'],
    ['RareError', 'UNKNOWN'],
  ])('traduce %s a %s', (name, code) => {
    const info = classifyCameraError({ name });

    expect(info.code).toBe(code);
    expect(info.name).toBe(name);
    expect(info.userMessage.length).toBeGreaterThan(10);
  });

  it('reconoce un DOMException real', () => {
    expect(classifyCameraError(new DOMException('x', 'NotAllowedError')).code).toBe(
      'PERMISSION_DENIED',
    );
  });

  it('trata el rechazo `false` de zxing como video bloqueado', () => {
    expect(classifyCameraError(false).code).toBe('PLAY_BLOCKED');
  });

  it('da instrucciones de iPhone cuando el permiso se negó en iOS', () => {
    expect(classifyCameraError({ name: 'NotAllowedError' }, true).userMessage).toContain(
      'Ajustes → Safari',
    );
    expect(classifyCameraError({ name: 'NotAllowedError' }, false).userMessage).toContain(
      'candado',
    );
  });

  it('no falla con valores que no son errores', () => {
    expect(classifyCameraError('boom')).toEqual(
      expect.objectContaining({ code: 'UNKNOWN', name: 'Error' }),
    );
    expect(classifyCameraError(null).code).toBe('UNKNOWN');
  });
});
