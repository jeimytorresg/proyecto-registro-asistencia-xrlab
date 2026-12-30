import { existsSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import type { NextFunction, Request, Response } from 'express';

const API_PATH = /^\/api(\/|$)/i;
const HASHED_FILE = /-[A-Za-z0-9_]{8}\.(js|css|woff2?)$/;
const CACHE_FOREVER = 'public, max-age=31536000, immutable';
const ALWAYS_REVALIDATE = 'no-cache';
const PERMISSIONS_POLICY = 'camera=(self), microphone=(), geolocation=()';

function isPageRequest(request: Request): boolean {
  return (request.method === 'GET' || request.method === 'HEAD') && extname(request.path) === '';
}

function onlyForWeb(handler: (request: Request, response: Response, next: NextFunction) => void) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (API_PATH.test(request.path)) {
      next();
      return;
    }

    handler(request, response, next);
  };
}

export function serveWeb(app: NestExpressApplication, webDistDir: string): void {
  const root = resolve(webDistDir);
  const indexFile = join(root, 'index.html');

  if (!existsSync(indexFile)) {
    throw new Error(`WEB_DIST_DIR no tiene la web compilada: falta ${indexFile}`);
  }

  app.use(onlyForWeb(compression()));
  app.use(
    onlyForWeb((_request, response, next) => {
      response.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
      next();
    }),
  );
  app.useStaticAssets(root, {
    index: false,
    redirect: false,
    setHeaders: (response: Response, filePath: string) => {
      response.setHeader('Cache-Control', HASHED_FILE.test(basename(filePath)) ? CACHE_FOREVER : ALWAYS_REVALIDATE);
    },
  });
  app.use(
    onlyForWeb((request, response, next) => {
      if (!isPageRequest(request)) {
        next();
        return;
      }

      response.setHeader('Cache-Control', ALWAYS_REVALIDATE);
      response.sendFile(indexFile, { cacheControl: false });
    }),
  );
}
