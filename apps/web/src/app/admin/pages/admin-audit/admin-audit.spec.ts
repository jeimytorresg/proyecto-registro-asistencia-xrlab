import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { openAdminPage } from '../../testing/admin-page';
import { AdminAudit } from './admin-audit';

const ROW = {
  id: 'l-1',
  actorEmail: 'admin@xrlab.test',
  actorRole: 'ADMIN',
  action: 'STUDENT_UPDATED',
  entityType: 'students',
  entityId: 's-1',
  source: 'ADMIN_PANEL',
  reason: 'Corrección de correo',
  createdAt: '2026-12-01T18:00:00.000Z',
  requestId: null,
};

describe('AdminAudit', () => {
  const audit = vi.fn();
  const open = () => openAdminPage(AdminAudit, [{ provide: AdminPc4Service, useValue: { audit } }]);

  beforeEach(() => {
    audit.mockReset();
    audit.mockResolvedValue({ rows: [ROW], total: 1, limit: 50, offset: 0 });
  });

  it('muestra quién hizo qué y por qué', async () => {
    const page = await open();

    expect(audit).toHaveBeenCalledWith({});
    expect(page.text()).toContain('admin@xrlab.test');
    expect(page.text()).toContain('Corrección de correo');
  });

  it('filtra solo por lo que se escribió', async () => {
    const page = await open();
    page.fill({ '#a-actor': 'docente' });
    await page.submit();

    expect(audit).toHaveBeenLastCalledWith({ actor: 'docente' });
  });

  it('un error de carga desaparece cuando la siguiente búsqueda sale bien', async () => {
    audit.mockRejectedValueOnce(new Error('Sin conexión'));
    const page = await open();
    expect(page.alert('err')).toContain('Sin conexión');

    await page.submit();

    expect(page.alert('err')).toBeNull();
  });
});
