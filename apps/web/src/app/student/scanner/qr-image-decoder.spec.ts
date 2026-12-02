import { decodeQrFromImage, QrNotFoundError } from './qr-image-decoder';
import { fakePlatform, fakeZxing } from './scanner-platform.fake';

const photo = new Blob(['x'], { type: 'image/jpeg' });

describe('decodeQrFromImage', () => {
  it('usa el lector nativo cuando existe', async () => {
    const platform = fakePlatform({
      detector: { detect: vi.fn().mockResolvedValue([{ rawValue: 'token-nativo' }]) },
    });

    await expect(decodeQrFromImage(photo, platform)).resolves.toBe('token-nativo');
    expect(platform.zxing.decodeFromImageUrl).not.toHaveBeenCalled();
  });

  it('cae a zxing si el lector nativo no encuentra nada, y libera la URL', async () => {
    const platform = fakePlatform({ detector: { detect: vi.fn().mockResolvedValue([]) } });

    await expect(decodeQrFromImage(photo, platform)).resolves.toBe('token-foto');
    expect(platform.revokeObjectUrl).toHaveBeenCalledWith('blob:foto');
  });

  it('cae a zxing si el lector nativo falla con la imagen', async () => {
    const platform = fakePlatform({
      detector: { detect: vi.fn().mockRejectedValue(new Error('HEIC')) },
    });

    await expect(decodeQrFromImage(photo, platform)).resolves.toBe('token-foto');
  });

  it('usa zxing directo en navegadores sin lector nativo', async () => {
    const platform = fakePlatform();

    await expect(decodeQrFromImage(photo, platform)).resolves.toBe('token-foto');
    expect(platform.createImageBitmap).not.toHaveBeenCalled();
  });

  it('avisa con un mensaje claro cuando la foto no tiene QR', async () => {
    const platform = fakePlatform({ zxing: fakeZxing(new Error('NotFoundException')) });

    await expect(decodeQrFromImage(photo, platform)).rejects.toBeInstanceOf(QrNotFoundError);
    expect(platform.revokeObjectUrl).toHaveBeenCalled();
  });

  it('trata un texto vacío como foto sin QR', async () => {
    await expect(
      decodeQrFromImage(photo, fakePlatform({ zxing: fakeZxing('') })),
    ).rejects.toBeInstanceOf(QrNotFoundError);
  });
});
