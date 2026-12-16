// Función de Vercel que atiende toda la API (/api/** se reescribe aquí en vercel.json).
// Usa la API NestJS compilada por `npm --prefix apps/api run build` (parte del buildCommand de vercel.json).
import { handler } from '../apps/api/dist/serverless.js';

export default handler;
