import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Response } from 'express';
import { UNKNOWN_REQUEST_ID } from './api-response';

/** Inyecta el request id que asignó `requestIdMiddleware` (el mismo que viaja en la respuesta). */
export const RequestId = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const response = context.switchToHttp().getResponse<Response>();

  return String(response.locals?.['requestId'] ?? UNKNOWN_REQUEST_ID);
});
