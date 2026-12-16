import { MessagedResponse } from './messaged-response';

describe('MessagedResponse', () => {
  it('conserva el dato y el mensaje elegidos por el handler', () => {
    const response = new MessagedResponse({ reused: true }, 'Sesión de kiosko reutilizada.');

    expect(response.data).toEqual({ reused: true });
    expect(response.message).toBe('Sesión de kiosko reutilizada.');
  });
});
