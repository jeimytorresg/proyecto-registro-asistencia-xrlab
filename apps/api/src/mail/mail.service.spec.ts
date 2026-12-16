import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { MailService } from './mail.service';

type ConfigValues = Partial<Pick<Env, 'RESEND_API_KEY' | 'MAIL_FROM' | 'NODE_ENV'>>;

function buildService(values: ConfigValues): MailService {
  const config = { get: jest.fn((key: keyof ConfigValues) => values[key]) };

  return new MailService(config as unknown as ConfigService<Env, true>);
}

const message = { to: 'ana@xrlab.test', subject: 'Hola\r\nBcc: otro@x.test', text: 'Texto' };

describe('MailService', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('isConfigured refleja si hay RESEND_API_KEY', () => {
    expect(buildService({}).isConfigured()).toBe(false);
    expect(buildService({ RESEND_API_KEY: 're_123' }).isConfigured()).toBe(true);
  });

  it('sin proveedor no envía y devuelve SKIPPED_NO_PROVIDER', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(buildService({ NODE_ENV: 'development' }).send(message)).resolves.toBe('SKIPPED_NO_PROVIDER');
    await expect(buildService({ NODE_ENV: 'production' }).send(message)).resolves.toBe('SKIPPED_NO_PROVIDER');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('envía por Resend sin saltos de línea en el asunto', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await buildService({ RESEND_API_KEY: 're_123', MAIL_FROM: 'XRLAB <x@xrlab.test>' }).send(message);

    expect(result).toBe('SENT');
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { subject: string; to: string[]; from: string };
    expect(body.subject).toBe('Hola Bcc: otro@x.test');
    expect(body.to).toEqual(['ana@xrlab.test']);
    expect(body.from).toBe('XRLAB <x@xrlab.test>');
  });

  it('lanza si Resend responde con error', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 422 }) as unknown as typeof fetch;

    await expect(buildService({ RESEND_API_KEY: 're_123' }).send(message)).rejects.toThrow('Resend respondió 422');
  });
});
