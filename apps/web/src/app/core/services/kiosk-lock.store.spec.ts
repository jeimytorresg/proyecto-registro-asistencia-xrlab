import { TestBed } from '@angular/core/testing';
import { MemoryStorage } from '../../../testing/memory-storage';
import { KIOSK_LOCK_STORAGE, KioskLockStore } from './kiosk-lock.store';

class BrokenStorage extends MemoryStorage {
  override getItem(): string | null {
    throw new Error('SecurityError');
  }

  override setItem(): void {
    throw new Error('SecurityError');
  }

  override removeItem(): void {
    throw new Error('SecurityError');
  }
}

function createStore(storage: Storage | null): KioskLockStore {
  TestBed.configureTestingModule({
    providers: [{ provide: KIOSK_LOCK_STORAGE, useValue: storage }],
  });

  return TestBed.inject(KioskLockStore);
}

describe('KioskLockStore', () => {
  it('empieza desbloqueado', () => {
    expect(createStore(new MemoryStorage()).isLocked()).toBe(false);
  });

  it('el bloqueo sigue después de recargar la página', () => {
    const storage = new MemoryStorage();
    createStore(storage).lock();
    TestBed.resetTestingModule();

    expect(createStore(storage).isLocked()).toBe(true);
  });

  it('unlock quita el bloqueo del dispositivo', () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    store.lock();

    store.unlock();

    expect(store.isLocked()).toBe(false);
    expect(storage.length).toBe(0);
  });

  it('si el storage falla el bloqueo queda en memoria', () => {
    const store = createStore(new BrokenStorage());

    store.lock();
    expect(store.isLocked()).toBe(true);

    store.unlock();
    expect(store.isLocked()).toBe(false);
  });

  it('funciona sin storage disponible', () => {
    const store = createStore(null);

    store.lock();

    expect(store.isLocked()).toBe(true);
  });
});
