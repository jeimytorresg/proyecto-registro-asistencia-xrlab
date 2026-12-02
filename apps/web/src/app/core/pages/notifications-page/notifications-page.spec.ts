import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AppNotification, NotificationPage } from '../../models/notification.models';
import { NotificationsService } from '../../services/notifications.service';
import { NotificationsPage } from './notifications-page';

function notification(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: 'n1',
    type: 'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
    title: 'Entrada fuera de horario',
    body: 'Ada registró su entrada a las 18:40.',
    linkPath: '/admin/attendance',
    entityType: 'attendance_record',
    entityId: 'r1',
    readAt: null,
    createdAt: '2026-12-02T15:00:00.000Z',
    ...overrides,
  };
}

describe('NotificationsPage', () => {
  const unread = signal(1);
  let list: ReturnType<typeof vi.fn>;
  let markRead: ReturnType<typeof vi.fn>;
  let markAllRead: ReturnType<typeof vi.fn>;

  async function render(page: NotificationPage) {
    list.mockResolvedValue(page);
    const fixture = TestBed.createComponent(NotificationsPage);
    await fixture.whenStable();
    fixture.detectChanges();

    return {
      fixture,
      root: fixture.nativeElement as HTMLElement,
      component: fixture.componentInstance,
    };
  }

  beforeEach(async () => {
    unread.set(1);
    list = vi.fn();
    markRead = vi.fn().mockResolvedValue(undefined);
    markAllRead = vi.fn().mockResolvedValue(undefined);

    await TestBed.configureTestingModule({
      imports: [NotificationsPage],
      providers: [
        provideRouter([]),
        { provide: NotificationsService, useValue: { unread, list, markRead, markAllRead } },
      ],
    }).compileComponents();
  });

  it('muestra el estado vacío cuando no hay avisos', async () => {
    const { root } = await render({ rows: [], total: 0, unread: 0 });

    expect(root.textContent).toContain('Todavía no tienes avisos');
  });

  it('lista los avisos y marca los no leídos', async () => {
    const { root } = await render({
      rows: [notification(), notification({ id: 'n2', readAt: '2026-12-02T16:00:00.000Z' })],
      total: 2,
      unread: 1,
    });

    expect(root.querySelectorAll('.item')).toHaveLength(2);
    expect(root.querySelectorAll('.item.unread')).toHaveLength(1);
    expect(root.textContent).toContain('Entrada fuera de horario');
  });

  it('al abrir un aviso lo marca leído y navega a su ruta interna', async () => {
    const { component } = await render({ rows: [notification()], total: 1, unread: 1 });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);

    await component.open(component.rows()![0]!);

    expect(markRead).toHaveBeenCalledWith('n1');
    expect(navigate).toHaveBeenCalledWith('/admin/attendance');
    expect(component.rows()![0]!.readAt).not.toBeNull();
  });

  it('no navega a rutas externas', async () => {
    const { component } = await render({
      rows: [notification({ linkPath: '//evil.example', readAt: '2026-12-02T16:00:00.000Z' })],
      total: 1,
      unread: 0,
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');

    await component.open(component.rows()![0]!);

    expect(navigate).not.toHaveBeenCalled();
    expect(markRead).not.toHaveBeenCalled();
  });

  it('marca todo como leído', async () => {
    const { component } = await render({
      rows: [notification(), notification({ id: 'n2' })],
      total: 2,
      unread: 2,
    });

    await component.markAllRead();

    expect(markAllRead).toHaveBeenCalled();
    expect(component.rows()!.every((row) => row.readAt !== null)).toBe(true);
  });

  it('el filtro "solo sin leer" vuelve a pedir la lista', async () => {
    const { component } = await render({ rows: [], total: 0, unread: 0 });

    component.toggleUnreadOnly();

    expect(list).toHaveBeenLastCalledWith({ unreadOnly: true, limit: 20, offset: 0 });
  });

  it('"Ver más" agrega la siguiente página', async () => {
    const { component } = await render({ rows: [notification()], total: 2, unread: 1 });
    expect(component.hasMore()).toBe(true);

    list.mockResolvedValue({ rows: [notification({ id: 'n2' })], total: 2, unread: 1 });
    await component.load(true);

    expect(list).toHaveBeenLastCalledWith({ unreadOnly: false, limit: 20, offset: 1 });
    expect(component.rows()!.map((row) => row.id)).toEqual(['n1', 'n2']);
    expect(component.hasMore()).toBe(false);
  });

  it('si marcar como leído falla, muestra el error', async () => {
    const { component } = await render({ rows: [notification()], total: 1, unread: 1 });
    markRead.mockRejectedValue(new Error('No se pudo marcar'));

    await component.markRead(component.rows()![0]!);

    expect(component.error()).toBe('No se pudo marcar');
    expect(component.rows()![0]!.readAt).toBeNull();
  });

  it('descarta la respuesta de una carga anterior si cambió el filtro', async () => {
    const { component } = await render({ rows: [], total: 0, unread: 0 });
    let resolveOld!: (page: NotificationPage) => void;
    list.mockReturnValueOnce(new Promise<NotificationPage>((resolve) => (resolveOld = resolve)));
    list.mockResolvedValueOnce({ rows: [notification({ id: 'nuevo' })], total: 1, unread: 1 });

    const old = component.load();
    await component.load();
    resolveOld({ rows: [notification({ id: 'viejo' })], total: 1, unread: 1 });
    await old;

    expect(component.rows()!.map((row) => row.id)).toEqual(['nuevo']);
  });

  it('al ver más no repite avisos ya mostrados', async () => {
    const { component } = await render({ rows: [notification()], total: 3, unread: 1 });
    list.mockResolvedValue({
      rows: [notification(), notification({ id: 'n3' })],
      total: 3,
      unread: 1,
    });

    await component.load(true);

    expect(component.rows()!.map((row) => row.id)).toEqual(['n1', 'n3']);
  });

  it('muestra el error si no se pudo cargar', async () => {
    list.mockRejectedValue(new Error('Sin conexión'));
    const fixture = TestBed.createComponent(NotificationsPage);
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Sin conexión');
  });
});
