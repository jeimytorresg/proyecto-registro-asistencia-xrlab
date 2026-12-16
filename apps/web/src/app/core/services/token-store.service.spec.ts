import { TestBed } from '@angular/core/testing';
import { TokenStore } from './token-store.service';

const TOKENS = { accessToken: 'access-1', expiresIn: 900 };

describe('TokenStore', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('guarda el access token solo en memoria', () => {
    const store = TestBed.inject(TokenStore);

    store.save(TOKENS);

    expect(store.validAccessToken()).toBe('access-1');
  });

  it('da por vencido el access token 30 s antes de su expiración', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'));
    const store = TestBed.inject(TokenStore);

    store.save(TOKENS);
    vi.setSystemTime(new Date('2026-11-25T12:14:29Z'));
    expect(store.validAccessToken()).toBe('access-1');

    vi.setSystemTime(new Date('2026-11-25T12:14:30Z'));
    expect(store.validAccessToken()).toBeNull();
  });

  it('clear borra el access token', () => {
    const store = TestBed.inject(TokenStore);
    store.save(TOKENS);

    store.clear();

    expect(store.validAccessToken()).toBeNull();
  });

  it('sin token guardado no devuelve nada', () => {
    expect(TestBed.inject(TokenStore).validAccessToken()).toBeNull();
  });
});
