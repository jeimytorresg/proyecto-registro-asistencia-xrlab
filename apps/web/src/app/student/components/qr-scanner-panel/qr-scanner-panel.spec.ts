import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { DeviceErrorReporterService } from '../../../core/services/device-error-reporter.service';
import { SCANNER_PLATFORM, type ScannerPlatform } from '../../scanner/scanner-platform';
import { fakePlatform, fakeStream, fakeZxing } from '../../scanner/scanner-platform.fake';
import { QrScannerPanel } from './qr-scanner-panel';

describe('QrScannerPanel', () => {
  let reporter: { report: ReturnType<typeof vi.fn> };

  function create(platform: ScannerPlatform): ComponentFixture<QrScannerPanel> {
    reporter = { report: vi.fn() };
    TestBed.configureTestingModule({
      imports: [QrScannerPanel],
      providers: [
        { provide: SCANNER_PLATFORM, useValue: platform },
        { provide: DeviceErrorReporterService, useValue: reporter },
      ],
    });

    const fixture = TestBed.createComponent(QrScannerPanel);
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    video.play = vi.fn().mockResolvedValue(undefined);
    fixture.detectChanges();
    return fixture;
  }

  function text(fixture: ComponentFixture<QrScannerPanel>): string {
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  function photoEvent(): Event {
    const file = new File(['x'], 'qr.jpg', { type: 'image/jpeg' });
    return { target: { files: [file], value: 'C:\\qr.jpg' } } as unknown as Event;
  }

  it('abre la cámara y emite el token leído', async () => {
    const platform = fakePlatform();
    const fixture = create(platform);
    const tokens: string[] = [];
    fixture.componentInstance.tokenScanned.subscribe((token) => tokens.push(token));

    await fixture.componentInstance.start();
    platform.zxing.push('token-camara');

    expect(fixture.componentInstance.active()).toBe(true);
    expect(tokens).toEqual(['token-camara']);
    expect(text(fixture)).toContain('Detener cámara');
  });

  it('muestra un mensaje útil y reporta el error si se niega el permiso', async () => {
    const denied = new DOMException('x', 'NotAllowedError');
    const fixture = create(fakePlatform({ getUserMedia: vi.fn().mockRejectedValue(denied) }));

    await fixture.componentInstance.start();

    expect(fixture.componentInstance.active()).toBe(false);
    expect(text(fixture)).toContain('No diste permiso para usar la cámara');
    expect(reporter.report).toHaveBeenCalledWith('CAMERA_START', denied, expect.any(Object));
  });

  it('reporta CAMERA_PLAY cuando el navegador no deja reproducir el video', async () => {
    const fixture = create(fakePlatform());
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement;
    video.play = vi.fn().mockRejectedValue(new DOMException('x', 'NotAllowedError'));

    await fixture.componentInstance.start();

    expect(text(fixture)).toContain('no dejó mostrar la cámara');
    expect(reporter.report).toHaveBeenCalledWith(
      'CAMERA_PLAY',
      expect.anything(),
      expect.any(Object),
    );
  });

  it('lee el QR desde una foto', async () => {
    const fixture = create(fakePlatform());
    const tokens: string[] = [];
    fixture.componentInstance.tokenScanned.subscribe((token) => tokens.push(token));
    const event = photoEvent();

    await fixture.componentInstance.readPhoto(event);

    expect(tokens).toEqual(['token-foto']);
    expect((event.target as HTMLInputElement).value).toBe('');
  });

  it('avisa y reporta cuando la foto no tiene QR', async () => {
    const fixture = create(fakePlatform({ zxing: fakeZxing(new Error('NotFound')) }));

    await fixture.componentInstance.readPhoto(photoEvent());

    expect(text(fixture)).toContain('No encontramos un QR en la foto');
    expect(reporter.report).toHaveBeenCalledWith('IMAGE_DECODE', expect.anything());
  });

  it('no emite tokens de la cámara mientras el padre valida otro QR', async () => {
    const platform = fakePlatform();
    const fixture = create(platform);
    const tokens: string[] = [];
    fixture.componentInstance.tokenScanned.subscribe((token) => tokens.push(token));

    await fixture.componentInstance.start();
    fixture.componentRef.setInput('busy', true);
    platform.zxing.push('token-repetido');

    expect(tokens).toEqual([]);
  });

  it('reporta las fallas del lector de QR', async () => {
    const platform = fakePlatform();
    const fixture = create(platform);

    await fixture.componentInstance.start();
    platform.zxing.pushError('IllegalStateException');

    expect(reporter.report).toHaveBeenCalledWith(
      'QR_DECODER',
      expect.anything(),
      expect.any(Object),
    );
  });

  it('no queda activa si la cámara se apagó mientras se abría', async () => {
    let grant: (stream: MediaStream) => void = () => undefined;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => (grant = resolve)));
    const fixture = create(fakePlatform({ getUserMedia }));

    const starting = fixture.componentInstance.start();
    fixture.componentInstance.stop();
    grant(fakeStream());
    await starting;

    expect(fixture.componentInstance.active()).toBe(false);
  });

  it('no lee fotos mientras el padre valida otro QR', async () => {
    const platform = fakePlatform();
    const fixture = create(platform);
    fixture.componentRef.setInput('busy', true);

    await fixture.componentInstance.readPhoto(photoEvent());

    expect(platform.zxing.decodeFromImageUrl).not.toHaveBeenCalled();
    expect(text(fixture)).toContain('Validando QR');
  });

  it('oculta "Activar cámara" y reporta el navegador sin soporte', () => {
    const fixture = create(
      fakePlatform({
        environment: {
          navigator: { userAgent: 'Mozilla/5.0' },
          window: { isSecureContext: false },
        },
      }),
    );

    expect(text(fixture)).not.toContain('Activar cámara');
    expect(text(fixture)).toContain('Leer desde una foto');
    expect(reporter.report).toHaveBeenCalledWith('UNSUPPORTED_BROWSER', {
      name: 'INSECURE_CONTEXT',
    });
  });

  it('apaga la cámara cuando la página pasa a segundo plano', async () => {
    const fixture = create(fakePlatform());
    await fixture.componentInstance.start();

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

    expect(fixture.componentInstance.active()).toBe(false);
  });
});
