import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

type NodeHandler = (req: IncomingMessage, res: ServerResponse) => void;

let appHandler: Promise<NodeHandler> | null = null;

/** Misma app que `main.ts` (misma configuración global), pero sin `listen`: la plataforma entrega cada petición. */
async function createAppHandler(): Promise<NodeHandler> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: ['error', 'warn'],
  });

  configureApp(app);
  await app.init();

  return app.getHttpAdapter().getInstance() as NodeHandler;
}

/**
 * Punto de entrada para Vercel (`api/index.mjs`). La app se crea una vez por instancia (arranque en frío) y se
 * reutiliza en las invocaciones siguientes. Si el arranque falla, el próximo pedido vuelve a intentarlo.
 */
export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  appHandler ??= createAppHandler().catch((error: unknown) => {
    appHandler = null;
    throw error;
  });

  (await appHandler)(req, res);
}
