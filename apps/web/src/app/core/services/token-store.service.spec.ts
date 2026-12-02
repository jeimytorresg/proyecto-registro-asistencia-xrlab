import { TestBed } from '@angular/core/testing';
import { MemoryStorage } from '../../../testing/memory-storage';
import { REFRESH_TOKEN_KEY, REFRESH_TOKEN_STORAGE, TokenStore } from './token-store.service';

class FailingStorage extends MemoryStorage {
  failWrites = true;

  override setItem(key: string, value: string): void {
    if (this.failWrites) {
      throw new Error('QuotaExceededError');
    }

    super.setItem(key, value);
  }
}

const TOKENS = { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 900 };

function createStore(storage: Storage | null): TokenStore {
  TestBed.configureTestingModule({
    providers: [{ provide: REFRESH_TOKEN_STORAGE, useValue: storage }],
  });

  return TestBed.inject(TokenStore);
}

describe('TokenStore', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('guarda el refresh token en el storage y el access token solo en memoria', () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);

    store.save(TOKENS);

    expect(storage.getItem(REFRESH_TOKEN_KEY)).toBe('refresh-1');
    expect(storage.length).toBe(1);
    expect(store.validAccessToken()).toBe('access-1');
  });

  it('recupera el refresh token de una pestaña recargada', () => {
    const storage = new MemoryStorage();
    storage.setItem(REFRESH_TOKEN_KEY, 'refresh-previo');

    const store = createStore(storage);

    expect(store.refreshToken()).toBe('refresh-previo');
    expect(store.validAccessToken()).toBeNull();
  });

  it('da por vencido el access token 30 s antes de su expiración', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'));
    const store = createStore(new MemoryStorage());

    store.save(TOKENS);
    vi.setSystemTime(new Date('2026-11-25T12:14:29Z'));
    expect(store.validAccessToken()).toBe('access-1');

    vi.setSystemTime(new Date('2026-11-25T12:14:30Z'));
    expect(store.validAccessToken()).toBeNull();
  });

  it('clear borra ambos tokens', () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    store.save(TOKENS);

    store.clear();

    expect(store.validAccessToken()).toBeNull();
    expect(store.refreshToken()).toBeNull();
    expect(storage.getItem(REFRESH_TOKEN_KEY)).toBeNull();
  });

  it('si el storage falla, conserva el refresh token en memoria', () => {
    const store = createStore(new FailingStorage());

    store.save(TOKENS);

    expect(store.refreshToken()).toBe('refresh-1');
  });

  it('si el storage rechaza el token nuevo, borra el anterior para no reusarlo al recargar', () => {
    const storage = new FailingStorage();
    storage.failWrites = false;
    storage.setItem(REFRESH_TOKEN_KEY, 'refresh-0');
    storage.failWrites = true;
    const store = createStore(storage);

    store.save(TOKENS);

    expect(storage.getItem(REFRESH_TOKEN_KEY)).toBeNull();
    expect(store.refreshToken()).toBe('refresh-1');
  });

  it('funciona sin storage disponible', () => {
    const store = createStore(null);

    store.save(TOKENS);
    expect(store.refreshToken()).toBe('refresh-1');

    store.clear();
    expect(store.refreshToken()).toBeNull();
  });
});
