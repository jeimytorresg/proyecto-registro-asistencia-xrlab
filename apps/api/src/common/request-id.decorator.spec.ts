import 'reflect-metadata';
import { type ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RequestId } from './request-id.decorator';

type ParamFactory = (data: unknown, context: ExecutionContext) => string;

/** Extrae la función que Nest ejecuta para resolver el parámetro decorado. */
function extractFactory(): ParamFactory {
  class Sample {
    handler(@RequestId() _requestId: string): void {}
  }

  const metadata = Reflect.getMetadata(ROUTE_ARGS_METADATA, Sample, 'handler') as Record<string, { factory: ParamFactory }>;
  const [entry] = Object.values(metadata);

  return entry!.factory;
}

const contextWith = (locals: Record<string, unknown> | undefined): ExecutionContext =>
  ({ switchToHttp: () => ({ getResponse: () => ({ locals }) }) }) as unknown as ExecutionContext;

describe('RequestId', () => {
  const factory = extractFactory();

  it('devuelve el request id que dejó el middleware', () => {
    expect(factory(undefined, contextWith({ requestId: 'req-9' }))).toBe('req-9');
  });

  it('devuelve "unknown" si la respuesta no tiene requestId', () => {
    expect(factory(undefined, contextWith({}))).toBe('unknown');
  });

  it('devuelve "unknown" si la respuesta no tiene locals', () => {
    expect(factory(undefined, contextWith(undefined))).toBe('unknown');
  });
});
