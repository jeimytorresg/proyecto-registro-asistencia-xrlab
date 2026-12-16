import { ChangeDetectionStrategy, Component, inject, type OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { PendingScanStore } from '../../../core/qr/pending-scan.store';
import { tokenFromFragment } from '../../../core/qr/qr-link';

@Component({
  selector: 'app-scan-link-page',
  template: '<p class="visually-hidden" role="status">Abriendo el registro de asistencia…</p>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScanLinkPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly pendingScan = inject(PendingScanStore);

  ngOnInit(): void {
    const token = tokenFromFragment(this.route.snapshot.fragment);

    if (token) {
      this.pendingScan.save(token);
    }

    void this.router.navigateByUrl('/student', { replaceUrl: true });
  }
}
