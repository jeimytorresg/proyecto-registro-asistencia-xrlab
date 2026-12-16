// Login compartido por los scripts pcN-verify: POST {apiBaseUrl}/auth/login contra la API NestJS.
// Los usuarios y la contraseña son los de desarrollo (database:seed:users + database:seed:passwords).
export const DEV_PASSWORD = 'Xrlab.Dev.2026!';

export function createSignIn({ apiBaseUrl, password = DEV_PASSWORD }) {
  return async function signIn(email) {
    const response = await fetch(`${apiBaseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await response.json();
    const token = body?.data?.accessToken;

    if (!response.ok || !token) {
      throw new Error(`No se pudo iniciar sesión con ${email}: ${JSON.stringify(body)}`);
    }

    return token;
  };
}
