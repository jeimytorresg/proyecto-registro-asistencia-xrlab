import type { Queryable } from '../src/notifications/notifications.types';

export type FakeResponse = { rows: unknown[]; rowCount?: number } | Error;

/**
 * Base de datos simulada para specs: responde según la primera expresión que coincida con el SQL.
 * Si la misma expresión aparece varias veces, cada respuesta se usa una vez y en orden (la última se repite).
 * Sin coincidencia devuelve `{ rows: [], rowCount: 0 }`.
 */
export function fakeDb(responses: Array<[RegExp, FakeResponse]> = []): {
  db: Queryable;
  query: jest.Mock;
} {
  const pending = [...responses];
  const query = jest.fn(async (text: string) => {
    const index = pending.findIndex(([pattern]) => pattern.test(text));

    if (index === -1) {
      return { rows: [], rowCount: 0 };
    }

    const [pattern, response] = pending[index]!;
    const repeats = pending.some(([other], i) => i > index && other.source === pattern.source);

    if (repeats) {
      pending.splice(index, 1);
    }

    if (response instanceof Error) {
      throw response;
    }

    return response;
  });

  return { db: { query } as unknown as Queryable, query };
}
