export interface DemoAccount {
  label: string;
  email: string;
}

/** Usuarios de la BD local (`database:seed:users` y `database:seed:passwords`). Nunca existen en producción. */
export interface DemoLogin {
  password: string;
  accounts: readonly DemoAccount[];
}

export interface AppEnvironment {
  production: boolean;
  apiBaseUrl: string;
  /**
   * Solo se define en `environment.development.ts`. El build de producción reemplaza ese archivo por
   * `environment.ts`, así que la contraseña de desarrollo no llega al bundle publicado.
   */
  demoLogin: DemoLogin | null;
}
