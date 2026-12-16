import type { AppEnvironment } from './app-environment';

export const environment: AppEnvironment = {
  production: false,
  // API Nest local (`npm run api:start`). Su CORS_ORIGINS ya permite http://127.0.0.1:4300.
  apiBaseUrl: 'http://127.0.0.1:3000/api',
  demoLogin: {
    // La asigna `npm run database:seed:passwords` (apps/api/scripts/seed-dev-passwords.mjs).
    password: 'Xrlab.Dev.2026!',
    accounts: [
      { label: 'Administrador', email: 'admin@xrlab.test' },
      { label: 'Docente', email: 'docente@xrlab.test' },
      { label: 'Estudiante', email: 'estudiante@xrlab.test' },
    ],
  },
};
