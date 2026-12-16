import { TestBed } from '@angular/core/testing';
import { MemoryStorage } from '../../../testing/memory-storage';
import { PENDING_SCAN_STORAGE, PendingScanStore } from './pending-scan.store';

class FailingStorage extends MemoryStorage {
  override setItem(): void {
    throw new Error('QuotaExceededError');
  }
}

function createStore(storage: Storage | null): PendingScanStore {
  TestBed.configureTestingModule({
    providers: [{ provide: PENDING_SCAN_STORAGE, useValue: storage }],
  });

  return TestBed.inject(PendingScanStore);
}

describe('PendingScanStore', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('entrega el token guardado una sola vez', () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);

    store.save('token-1');

    expect(store.take()).toBe('token-1');
    expect(store.take()).toBeNull();
    expect(storage.length).toBe(0);
  });

  it('recupera el token después de recargar la página', () => {
    const storage = new MemoryStorage();
    createStore(storage).save('token-1');
    TestBed.resetTestingModule();

    expect(createStore(storage).take()).toBe('token-1');
  });

  it('descarta un token guardado hace más de 2 minutos', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    const store = createStore(new MemoryStorage());
    store.save('token-viejo');

    vi.setSystemTime(new Date('2026-12-15T12:02:01Z'));

    expect(store.take()).toBeNull();
  });

  it('ignora lo que no sea un escaneo guardado por la app', () => {
    const storage = new MemoryStorage();
    storage.setItem('xrlab.pendingScan', '{"token":42}');

    expect(createStore(storage).take()).toBeNull();
    expect(storage.length).toBe(0);
  });

  it('ignora un JSON roto', () => {
    const storage = new MemoryStorage();
    storage.setItem('xrlab.pendingScan', '{roto');

    expect(createStore(storage).take()).toBeNull();
  });

  it('si el storage falla conserva el token en memoria', () => {
    const store = createStore(new FailingStorage());

    store.save('token-1');

    expect(store.take()).toBe('token-1');
  });

  it('funciona sin storage disponible', () => {
    const store = createStore(null);

    store.save('token-1');

    expect(store.take()).toBe('token-1');
    expect(store.take()).toBeNull();
  });
});
