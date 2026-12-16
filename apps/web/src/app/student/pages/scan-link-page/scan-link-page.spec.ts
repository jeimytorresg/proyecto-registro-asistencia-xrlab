import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { PendingScanStore } from '../../../core/qr/pending-scan.store';
import { ScanLinkPage } from './scan-link-page';

describe('ScanLinkPage', () => {
  const save = vi.fn();
  const navigateByUrl = vi.fn().mockResolvedValue(true);

  function open(fragment: string | null): void {
    TestBed.configureTestingModule({
      imports: [ScanLinkPage],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { fragment } } },
        { provide: Router, useValue: { navigateByUrl } },
        { provide: PendingScanStore, useValue: { save } },
      ],
    });

    TestBed.createComponent(ScanLinkPage).detectChanges();
  }

  beforeEach(() => {
    save.mockReset();
    navigateByUrl.mockClear();
  });

  it('guarda el token del enlace y abre la pantalla del estudiante sin dejarlo en el historial', () => {
    open('t=token-del-kiosko');

    expect(save).toHaveBeenCalledWith('token-del-kiosko');
    expect(navigateByUrl).toHaveBeenCalledWith('/student', { replaceUrl: true });
  });

  it('sin token en el enlace solo abre la pantalla del estudiante', () => {
    open(null);

    expect(save).not.toHaveBeenCalled();
    expect(navigateByUrl).toHaveBeenCalledWith('/student', { replaceUrl: true });
  });
});
