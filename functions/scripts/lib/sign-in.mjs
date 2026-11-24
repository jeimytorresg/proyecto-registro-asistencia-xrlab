// Login compartido por los scripts pcN-verify.
// - XRLAB_AUTH_MODE=api  -> POST {apiBaseUrl}/auth/login (backend NestJS propio, devuelve accessToken).
// - por defecto          -> Firebase Auth Emulator (comportamiento histórico).
export const DEV_PASSWORD = 'Xrlab.Dev.2026!';

export function createSignIn({ apiBaseUrl, password = DEV_PASSWORD }) {
  const useApi = process.env.XRLAB_AUTH_MODE === 'api';
  const authEmulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';

  return async function signIn(email) {
    const url = useApi
      ? `${apiBaseUrl}/auth/login`
      : `http://${authEmulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=dev`;
    const payload = useApi ? { email, password } : { email, password, returnSecureToken: true };

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    const token = useApi ? body?.data?.accessToken : body.idToken;

    if (!response.ok || !token) {
      throw new Error(`No se pudo iniciar sesión con ${email}: ${JSON.stringify(body)}`);
    }

    return token;
  };
}
