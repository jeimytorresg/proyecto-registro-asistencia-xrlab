import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE_KEY = 'xrlab:raw-response';

/** Marca un handler cuya respuesta (archivo, stream) NO debe envolverse en el envelope `{ ok, data, ... }`. */
export const RawResponse = (): MethodDecorator => SetMetadata(RAW_RESPONSE_KEY, true);
