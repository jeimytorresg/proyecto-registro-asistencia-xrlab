import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { MessagedResponse } from './messaged-response';
import { RawResponse } from './raw-response.decorator';
import { ResponseEnvelopeInterceptor } from './response-envelope.interceptor';
import { ResponseMessage } from './response-message.decorator';

class SampleController {
  @RawResponse()
  download(): void {}

  plain(): void {}
}

@ResponseMessage('Mensaje de clase.')
class MessagedClassController {
  handler(): void {}
}

function buildContext(handler: () => void, controller: new () => object, locals: Record<string, unknown> = {}): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getResponse: () => ({ locals, statusCode: 200, status: jest.fn() }) }),
  } as unknown as ExecutionContext;
}

describe('ResponseEnvelopeInterceptor (ramas adicionales)', () => {
  const interceptor = new ResponseEnvelopeInterceptor(new Reflector());

  it('con @RawResponse devuelve el resultado tal cual, sin envelope', async () => {
    const file = Buffer.from('xlsx');
    const next: CallHandler = { handle: () => of(file) };

    const result = await lastValueFrom(interceptor.intercept(buildContext(SampleController.prototype.download, SampleController), next));

    expect(result).toBe(file);
  });

  it('con MessagedResponse usa el mensaje del handler y no el estático', async () => {
    const next: CallHandler = { handle: () => of(new MessagedResponse({ reused: false }, 'Sesión de kiosko abierta.')) };
    const context = buildContext(MessagedClassController.prototype.handler, MessagedClassController, { requestId: 'req-7' });

    const result = await lastValueFrom(interceptor.intercept(context, next));

    expect(result).toEqual({ ok: true, data: { reused: false }, message: 'Sesión de kiosko abierta.', requestId: 'req-7' });
  });

  it('con MessagedResponse sin datos devuelve data null', async () => {
    const next: CallHandler = { handle: () => of(new MessagedResponse(undefined, 'Listo.')) };

    const result = await lastValueFrom(interceptor.intercept(buildContext(SampleController.prototype.plain, SampleController), next));

    expect(result).toMatchObject({ ok: true, data: null, message: 'Listo.' });
  });

  it('toma el mensaje de la clase cuando el handler no define uno', async () => {
    const next: CallHandler = { handle: () => of({ a: 1 }) };

    const result = await lastValueFrom(
      interceptor.intercept(buildContext(MessagedClassController.prototype.handler, MessagedClassController), next),
    );

    expect(result).toMatchObject({ data: { a: 1 }, message: 'Mensaje de clase.' });
  });
});
