import { TestBed } from '@angular/core/testing';
import {
  DECODE_WATCHDOG_MS,
  NATIVE_FAILURES_BEFORE_FALLBACK,
  QrCameraScanner,
  ScannerStartError,
  TOKEN_REPEAT_COOLDOWN_MS,
} from './qr-camera-scanner';
import { SCANNER_PLATFORM, type ScannerPlatform } from './scanner-platform';
import { camera, fakePlatform, fakeStream, fakeTrack, fakeVideo } from './scanner-platform.fake';

function setup(platform: ScannerPlatform): QrCameraScanner {
  TestBed.configureTestingModule({
    providers: [QrCameraScanner, { provide: SCANNER_PLATFORM, useValue: platform }],
  });

  return TestBed.inject(QrCameraScanner);
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('QrCameraScanner', () => {
  afterEach(() => vi.useRealTimers());

  it('pide la cámara trasera sin enumerar antes y prepara el video para Safari', async () => {
    const platform = fakePlatform();
    const scanner = setup(platform);
    const video = fakeVideo();

    await expect(scanner.start(video, { onToken: vi.fn() })).resolves.toBe(true);

    expect(platform.getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
    });
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.play).toHaveBeenCalled();
    expect(scanner.isRunning).toBe(true);
    expect(scanner.activeDeviceId()).toBe('back');
  });

  it('lee con zxing cuando no hay lector nativo y avisa el token', async () => {
    const platform = fakePlatform();
    const scanner = setup(platform);
    const onToken = vi.fn();

    await scanner.start(fakeVideo(), { onToken });
    platform.zxing.push(undefined);
    platform.zxing.push('token-1');

    expect(onToken).toHaveBeenCalledTimes(1);
    expect(onToken).toHaveBeenCalledWith('token-1');
  });

  it('lee con el BarcodeDetector nativo cuando existe', async () => {
    const detect = vi.fn().mockResolvedValue([{ rawValue: 'token-nativo' }]);
    const platform = fakePlatform({ detector: { detect } });
    const scanner = setup(platform);
    const onToken = vi.fn();

    await scanner.start(fakeVideo(), { onToken });
    await flush();

    expect(onToken).toHaveBeenCalledWith('token-nativo');
    expect(platform.zxing.decodeFromVideoElement).not.toHaveBeenCalled();
    scanner.stop();
  });

  it('tolera fallas sueltas del lector nativo y pasa a zxing si se repiten', async () => {
    vi.useFakeTimers();
    const platform = fakePlatform({
      detector: { detect: vi.fn().mockRejectedValue(new Error('no')) },
    });
    const scanner = setup(platform);
    const onDecoderError = vi.fn();

    await scanner.start(fakeVideo(), { onToken: vi.fn(), onDecoderError });
    await vi.advanceTimersByTimeAsync(200 * (NATIVE_FAILURES_BEFORE_FALLBACK - 2));
    expect(platform.zxing.decodeFromVideoElement).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200 * 2);

    expect(platform.zxing.decodeFromVideoElement).toHaveBeenCalledTimes(1);
    expect(onDecoderError).toHaveBeenCalledTimes(1);
    scanner.stop();
  });

  it('no repite el mismo token mientras sigue frente a la cámara', async () => {
    vi.useFakeTimers();
    const platform = fakePlatform();
    const scanner = setup(platform);
    const onToken = vi.fn();

    await scanner.start(fakeVideo(), { onToken });
    platform.zxing.push('token-1');
    platform.zxing.push('token-1');
    platform.zxing.push('token-2');
    vi.advanceTimersByTime(TOKEN_REPEAT_COOLDOWN_MS);
    platform.zxing.push('token-2');

    expect(onToken.mock.calls).toEqual([['token-1'], ['token-2'], ['token-2']]);
  });

  it('ignora los cuadros sin QR de zxing y reinicia su bucle si muere por otro error', async () => {
    const platform = fakePlatform();
    const scanner = setup(platform);
    const onDecoderError = vi.fn();

    await scanner.start(fakeVideo(), { onToken: vi.fn(), onDecoderError });
    platform.zxing.pushError('NotFoundException');
    expect(onDecoderError).not.toHaveBeenCalled();

    platform.zxing.pushError('IllegalStateException');
    await flush();

    expect(onDecoderError).toHaveBeenCalledTimes(1);
    expect(platform.zxing.decodeFromVideoElement).toHaveBeenCalledTimes(2);
  });

  it('devuelve false y cierra la cámara si se detuvo mientras pedía permiso', async () => {
    const track = fakeTrack({ deviceId: 'back' });
    let grant: (stream: MediaStream) => void = () => undefined;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => (grant = resolve)));
    const scanner = setup(fakePlatform({ getUserMedia }));

    const started = scanner.start(fakeVideo(), { onToken: vi.fn() });
    scanner.stop();
    grant(fakeStream(track));

    await expect(started).resolves.toBe(false);
    expect(track.stop).toHaveBeenCalled();
    expect(scanner.isRunning).toBe(false);
  });

  it('una corrida vieja cuyo play() falla no apaga la corrida nueva', async () => {
    const newTrack = fakeTrack({ deviceId: 'wide' });
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(fakeStream())
      .mockResolvedValueOnce(fakeStream(newTrack));
    const scanner = setup(fakePlatform({ getUserMedia }));
    const video = fakeVideo();
    let rejectFirstPlay: (error: unknown) => void = () => undefined;
    video.play = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => (rejectFirstPlay = reject)),
      )
      .mockResolvedValue(undefined);

    const first = scanner.start(video, { onToken: vi.fn() });
    await flush();
    const second = scanner.start(video, { onToken: vi.fn() });
    rejectFirstPlay(new DOMException('x', 'AbortError'));

    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(true);
    expect(newTrack.stop).not.toHaveBeenCalled();
    expect(scanner.isRunning).toBe(true);
  });

  it('reintenta con cualquier cámara si la configuración no se acepta', async () => {
    const stream = fakeStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('x', 'OverconstrainedError'))
      .mockResolvedValueOnce(stream);
    const scanner = setup(fakePlatform({ getUserMedia }));

    await scanner.start(fakeVideo(), { onToken: vi.fn() });

    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: false, video: true });
    expect(scanner.isRunning).toBe(true);
  });

  it('marca el permiso negado como error al abrir la cámara', async () => {
    const denied = new DOMException('x', 'NotAllowedError');
    const scanner = setup(fakePlatform({ getUserMedia: vi.fn().mockRejectedValue(denied) }));

    const error = await scanner.start(fakeVideo(), { onToken: vi.fn() }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ScannerStartError);
    expect((error as ScannerStartError).context).toBe('CAMERA_START');
    expect((error as ScannerStartError).cause).toBe(denied);
  });

  it('libera la cámara y marca CAMERA_PLAY si el video no se reproduce', async () => {
    const track = fakeTrack({ deviceId: 'back' });
    const scanner = setup(fakePlatform({ stream: fakeStream(track) }));
    const video = fakeVideo();
    video.play = vi.fn().mockRejectedValue(new DOMException('x', 'NotAllowedError'));

    const error = await scanner.start(video, { onToken: vi.fn() }).catch((e: unknown) => e);

    expect((error as ScannerStartError).context).toBe('CAMERA_PLAY');
    expect(track.stop).toHaveBeenCalled();
    expect(scanner.isRunning).toBe(false);
  });

  it('detiene la cámara y deja de avisar tokens', async () => {
    const track = fakeTrack({ deviceId: 'back' });
    const platform = fakePlatform({ stream: fakeStream(track) });
    const scanner = setup(platform);
    const onToken = vi.fn();
    const video = fakeVideo();

    await scanner.start(video, { onToken });
    scanner.stop();
    platform.zxing.push('tarde');

    expect(track.stop).toHaveBeenCalled();
    expect(platform.zxing.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
    expect(onToken).not.toHaveBeenCalled();
  });

  it('avisa cuando pasan 20 s sin leer un QR', async () => {
    vi.useFakeTimers();
    const scanner = setup(fakePlatform());
    const onSlowDecode = vi.fn();

    await scanner.start(fakeVideo(), { onToken: vi.fn(), onSlowDecode });
    vi.advanceTimersByTime(DECODE_WATCHDOG_MS - 1);
    expect(onSlowDecode).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(onSlowDecode).toHaveBeenCalledTimes(1);
  });

  it('no avisa lentitud si ya leyó un QR', async () => {
    vi.useFakeTimers();
    const platform = fakePlatform();
    const scanner = setup(platform);
    const onSlowDecode = vi.fn();

    await scanner.start(fakeVideo(), { onToken: vi.fn(), onSlowDecode });
    platform.zxing.push('token');
    vi.advanceTimersByTime(DECODE_WATCHDOG_MS);

    expect(onSlowDecode).not.toHaveBeenCalled();
  });

  it('lista las cámaras y cambia a la siguiente', async () => {
    const platform = fakePlatform({
      devices: [camera('back', 'Trasera'), camera('wide'), camera('', 'sin id')],
    });
    const scanner = setup(platform);
    const video = fakeVideo();

    await scanner.start(video, { onToken: vi.fn() });
    await flush();

    expect(scanner.cameras()).toEqual([
      { deviceId: 'back', label: 'Trasera' },
      { deviceId: 'wide', label: 'Cámara 2' },
    ]);

    await scanner.switchCamera(video);

    expect(platform.getUserMedia).toHaveBeenLastCalledWith({
      audio: false,
      video: { deviceId: { exact: 'wide' } },
    });
  });

  it('no cae a otra cámara cualquiera si la cámara elegida no acepta la configuración', async () => {
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(fakeStream())
      .mockRejectedValueOnce(new DOMException('x', 'OverconstrainedError'));
    const platform = fakePlatform({ getUserMedia, devices: [camera('back'), camera('wide')] });
    const scanner = setup(platform);
    const video = fakeVideo();

    await scanner.start(video, { onToken: vi.fn() });
    await flush();
    const error = await scanner.switchCamera(video).catch((e: unknown) => e);

    expect((error as ScannerStartError).context).toBe('CAMERA_SWITCH');
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('marca CAMERA_SWITCH si la otra cámara no abre', async () => {
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(fakeStream())
      .mockRejectedValueOnce(new DOMException('x', 'NotReadableError'));
    const platform = fakePlatform({ getUserMedia, devices: [camera('back'), camera('wide')] });
    const scanner = setup(platform);
    const video = fakeVideo();

    await scanner.start(video, { onToken: vi.fn() });
    await flush();
    const error = await scanner.switchCamera(video).catch((e: unknown) => e);

    expect((error as ScannerStartError).context).toBe('CAMERA_SWITCH');
  });

  it('no hace nada al cambiar de cámara si hay una sola', async () => {
    const platform = fakePlatform({ devices: [camera('back')] });
    const scanner = setup(platform);
    const video = fakeVideo();

    await scanner.start(video, { onToken: vi.fn() });
    await flush();
    await scanner.switchCamera(video);

    expect(platform.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('describe la cámara abierta para la telemetría', async () => {
    const track = fakeTrack({
      deviceId: 'back',
      width: 1280,
      height: 720,
      facingMode: 'environment',
      frameRate: 30,
    });
    const scanner = setup(fakePlatform({ stream: fakeStream(track) }));

    expect(scanner.videoSettings()).toBeUndefined();
    await scanner.start(fakeVideo(), { onToken: vi.fn() });

    expect(scanner.videoSettings()).toEqual({
      width: 1280,
      height: 720,
      facingMode: 'environment',
      frameRate: 30,
    });
    expect(scanner.activeCameraLabel()).toBe('Cámara trasera');
  });
});
