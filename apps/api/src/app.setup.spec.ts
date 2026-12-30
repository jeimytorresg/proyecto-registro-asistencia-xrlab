import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureApp } from './app.setup';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { ResponseEnvelopeInterceptor } from './common/response-envelope.interceptor';

function buildApp(nodeEnv: string) {
  const values: Record<string, unknown> = {
    NODE_ENV: nodeEnv,
    TRUST_PROXY_HOPS: 2,
    CORS_ORIGINS: ['https://app.xrlab.test'],
  };
  const config = { get: jest.fn((key: string) => values[key]) };
  const app = {
    get: jest.fn((token: unknown) => (token === ConfigService ? config : new Reflector())),
    set: jest.fn(),
    use: jest.fn(),
    enableCors: jest.fn(),
    useBodyParser: jest.fn(),
    setGlobalPrefix: jest.fn(),
    useGlobalFilters: jest.fn(),
    useGlobalInterceptors: jest.fn(),
  };

  return app;
}

describe('configureApp', () => {
  it('en producción confía en los saltos de proxy configurados para usar la IP real del cliente', () => {
    const app = buildApp('production');

    configureApp(app as unknown as NestExpressApplication);

    expect(app.set).toHaveBeenCalledWith('trust proxy', 2);
  });

  it.each(['development', 'test'])('en %s no toca "trust proxy"', (nodeEnv) => {
    const app = buildApp(nodeEnv);

    configureApp(app as unknown as NestExpressApplication);

    expect(app.set).not.toHaveBeenCalled();
  });

  it('configura CORS con los orígenes del entorno, prefijo api, filtro e interceptor globales', () => {
    const app = buildApp('test');

    configureApp(app as unknown as NestExpressApplication);

    expect(app.enableCors).toHaveBeenCalledWith(
      expect.objectContaining({ origin: ['https://app.xrlab.test'], credentials: true, maxAge: 600 }),
    );
    expect(app.useBodyParser).toHaveBeenCalledWith('json', { limit: '300kb' });
    expect(app.setGlobalPrefix).toHaveBeenCalledWith('api');
    expect(app.useGlobalFilters).toHaveBeenCalledWith(expect.any(AllExceptionsFilter));
    expect(app.useGlobalInterceptors).toHaveBeenCalledWith(expect.any(ResponseEnvelopeInterceptor));
    expect(app.use).toHaveBeenCalledTimes(2);
  });
});
