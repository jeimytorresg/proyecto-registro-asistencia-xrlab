export const PORT = 3901;
export const BASE_URL = `http://localhost:${PORT}`;
export const DATABASE_URL = 'postgresql://xrlab:xrlab_e2e@127.0.0.1:5435/xrlab_e2e';
export const PASSWORD = 'Xrlab.Dev.2026!';
export const KIOSK_CODE = 'XR-KIOSK-01';
export const ACCOUNTS = {
  admin: 'admin@xrlab.test',
  teacher: 'docente@xrlab.test',
  student: 'estudiante@xrlab.test',
} as const;
