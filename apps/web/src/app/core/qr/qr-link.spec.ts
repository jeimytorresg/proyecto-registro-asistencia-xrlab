import { buildQrLink, extractQrToken, QR_LINK_PATH, tokenFromFragment } from './qr-link';

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJqdGkiOiJhYmMifQ.firma_base64-url';

describe('qr-link', () => {
  it('arma el enlace con el origen de la página y el token en el fragmento', () => {
    expect(buildQrLink('https://xrlab.example', TOKEN)).toBe(
      `https://xrlab.example${QR_LINK_PATH}#t=${TOKEN}`,
    );
  });

  it('lee el token del fragmento con o sin #', () => {
    expect(tokenFromFragment(`t=${TOKEN}`)).toBe(TOKEN);
    expect(tokenFromFragment(`#t=${TOKEN}`)).toBe(TOKEN);
  });

  it('sin fragmento o sin token devuelve null', () => {
    expect(tokenFromFragment(null)).toBeNull();
    expect(tokenFromFragment(undefined)).toBeNull();
    expect(tokenFromFragment('')).toBeNull();
    expect(tokenFromFragment('otro=1')).toBeNull();
    expect(tokenFromFragment('t=   ')).toBeNull();
  });

  it('del texto escaneado saca el token si es un enlace del kiosko', () => {
    expect(extractQrToken(`  ${buildQrLink('https://xrlab.example', TOKEN)} `)).toBe(TOKEN);
  });

  it('acepta el token suelto de los QR anteriores', () => {
    expect(extractQrToken(` ${TOKEN} `)).toBe(TOKEN);
  });

  it('si el enlace no trae token devuelve el texto tal cual', () => {
    expect(extractQrToken('https://otro.example/#x=1')).toBe('https://otro.example/#x=1');
  });

  it('el enlace sobrevive a la codificación de caracteres especiales', () => {
    expect(extractQrToken(buildQrLink('https://xrlab.example', 'a+b/c=d'))).toBe('a+b/c=d');
  });
});
