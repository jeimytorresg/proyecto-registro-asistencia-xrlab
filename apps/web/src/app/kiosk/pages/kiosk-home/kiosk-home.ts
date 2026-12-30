import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  OnDestroy,
  inject,
  computed,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Copy, Maximize, Minimize, Power, RefreshCw } from 'lucide-angular';
import * as QRCode from 'qrcode';
import { environment } from '../../../../environments/environment';
import { apiErrorCode } from '../../../core/http/api-errors';
import type { CatalogKiosk } from '../../../core/models/admin-pc4.models';
import type {
  KioskSessionInfo,
  QrBatchResponse,
  QrBatchToken,
} from '../../../core/models/kiosk.models';
import { buildQrLink } from '../../../core/qr/qr-link';
import { AuthService } from '../../../core/services/auth.service';
import { KioskLockStore } from '../../../core/services/kiosk-lock.store';
import { KioskService } from '../../../core/services/kiosk.service';
import { Alert, Icon, Rings } from '../../../shared/ui';
import { KioskUnlock } from '../../components/kiosk-unlock-dialog/kiosk-unlock-dialog';
import type { LeaveConfirmable } from '../../guards/kiosk-leave.guard';
import { AFTER_HOURS_SHOW_MS, isLabOpen } from '../../kiosk-hours';
import {
  estimateServerOffsetMs,
  needsNextBatch,
  pickTokenForWindow,
  retryDelayMs,
  windowProgress,
} from '../../qr-rotation';

const DEFAULT_ROTATE_SECONDS = 10;
const MS_PER_SECOND = 1000;
const ENDED_SESSION_CODES: ReadonlySet<string> = new Set([
  'KIOSK_SESSION_NOT_FOUND',
  'KIOSK_SESSION_INACTIVE',
  'KIOSK_INACTIVE',
]);

@Component({
  selector: 'app-kiosk-home',
  imports: [Alert, Icon, Rings, RouterLink],
  templateUrl: './kiosk-home.html',
  styleUrl: './kiosk-home.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KioskHome implements OnDestroy, LeaveConfirmable {
  readonly auth = inject(AuthService);
  readonly showDevTools = !environment.production;
  readonly icons = {
    maximize: Maximize,
    minimize: Minimize,
    refresh: RefreshCw,
    copy: Copy,
    power: Power,
  };

  private readonly kioskService = inject(KioskService);
  private readonly kioskLock = inject(KioskLockStore);
  private readonly kioskUnlock = inject(KioskUnlock);
  private readonly router = inject(Router);
  private readonly pageOrigin = inject(DOCUMENT).location.origin;

  private readonly queryParams = toSignal(inject(ActivatedRoute).queryParamMap);

  /**
   * Kiosko pedido por enlace directo (`/kiosk?codigo=XR-KIOSK-02`), p. ej. el del equipo
   * físico. Sin código se muestra la lista de kioscos para elegir.
   */
  readonly requestedCode = computed(() => this.queryParams()?.get('codigo')?.trim() || null);

  /** Kioscos activos a elegir; null mientras carga. */
  readonly kiosks = signal<CatalogKiosk[] | null>(null);
  readonly kiosksError = signal<string | null>(null);
  /** Código del kiosko que se está abriendo (para marcar solo su botón). */
  readonly openingCode = signal<string | null>(null);

  readonly session = signal<KioskSessionInfo | null>(null);
  readonly batch = signal<QrBatchResponse | null>(null);
  readonly currentToken = signal<QrBatchToken | null>(null);
  readonly currentQrDataUrl = signal<string | null>(null);
  readonly statusMessage = signal('');
  /** Ventana del QR actual: alimenta la animación del marco de cuenta regresiva. */
  readonly tokenWindow = signal<{ jti: string; durationMs: number; elapsedMs: number } | null>(
    null,
  );
  readonly secondsLeft = signal<number | null>(null);
  readonly isFullscreen = signal(false);
  readonly error = signal<string | null>(null);
  readonly isBusy = signal(false);
  readonly isLocked = signal(this.kioskLock.isLocked());
  readonly isPaused = signal(false);

  private rotationTimer: ReturnType<typeof setInterval> | null = null;
  private lastRenderedToken = '';
  private refreshingSessionId: string | null = null;
  private isDestroyed = false;
  private serverOffsetMs = 0;
  private consecutiveBatchFailures = 0;
  private nextBatchAttemptAtMs = 0;
  private showUntilMs = 0;

  constructor() {
    void this.loadKiosks();
  }

  async loadKiosks(): Promise<void> {
    this.kiosksError.set(null);

    try {
      this.kiosks.set(await this.kioskService.listActiveKiosks());
    } catch (error) {
      this.kiosks.set([]);
      this.kiosksError.set(this.getErrorMessage(error));
    }
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    this.stopRotation();
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen.set(!!document.fullscreenElement);
  }

  async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // El navegador puede negar la pantalla completa; el kiosko sigue funcionando.
    }
  }

  async openKiosk(kioskCode: string): Promise<void> {
    if (this.isBusy()) {
      return;
    }

    this.isBusy.set(true);
    this.openingCode.set(kioskCode);
    this.error.set(null);

    try {
      const result = await this.kioskService.openSession(kioskCode);

      if (this.isDestroyed) {
        return;
      }

      this.session.set(result.session);
      this.statusMessage.set('');
      this.kioskLock.lock();
      this.isLocked.set(true);

      await this.refreshBatch();

      if (this.session() && !this.isDestroyed) {
        this.startRotation();
      }
    } catch (error) {
      this.error.set(this.getErrorMessage(error));
    } finally {
      this.isBusy.set(false);
      this.openingCode.set(null);
    }
  }

  async closeKiosk(): Promise<void> {
    const currentSession = this.session();

    if (!currentSession || this.isBusy()) {
      return;
    }

    if (this.isLocked() && !(await this.kioskUnlock.ask())) {
      return;
    }

    this.isBusy.set(true);
    this.error.set(null);

    try {
      await this.kioskService.closeSession(currentSession.id);
      this.releaseLock();
      this.clearSession();
      this.statusMessage.set('Cerraste la sesión del kiosko.');
    } catch (error) {
      this.error.set(this.getErrorMessage(error));
    } finally {
      this.isBusy.set(false);
    }
  }

  async canLeave(): Promise<boolean> {
    if (!this.isLocked() || !this.auth.isAuthenticated()) {
      return true;
    }

    if (!(await this.kioskUnlock.ask())) {
      return false;
    }

    this.releaseLock();

    return true;
  }

  async exitKioskMode(): Promise<void> {
    if (this.isLocked() && !(await this.kioskUnlock.ask())) {
      return;
    }

    this.releaseLock();
    await this.router.navigateByUrl('/admin');
  }

  async refreshBatch(): Promise<void> {
    this.showUntilMs = Date.now() + AFTER_HOURS_SHOW_MS;
    this.isPaused.set(false);
    this.nextBatchAttemptAtMs = 0;
    await this.fetchBatch();
  }

  async copyCurrentToken(): Promise<void> {
    const token = this.currentToken()?.token;

    if (!token) {
      return;
    }

    await navigator.clipboard.writeText(token);
    this.statusMessage.set('');
  }

  private releaseLock(): void {
    this.kioskLock.unlock();
    this.isLocked.set(false);
  }

  private startRotation(): void {
    this.stopRotation();

    // Se revisa varias veces por segundo para que el QR cambie justo cuando el anillo termina.
    this.rotationTimer = setInterval(() => {
      if (this.shouldPause()) {
        this.pause();
        return;
      }

      this.isPaused.set(false);
      this.prefetchBatchIfDue();
      void this.renderCurrentToken();
    }, 250);
  }

  private stopRotation(): void {
    if (this.rotationTimer) {
      clearInterval(this.rotationTimer);
      this.rotationTimer = null;
    }
  }

  private shouldPause(): boolean {
    return Date.now() >= this.showUntilMs && !isLabOpen(this.serverNowMs());
  }

  private pause(): void {
    if (this.isPaused()) {
      return;
    }

    this.isPaused.set(true);
    this.batch.set(null);
    this.error.set(null);
    this.clearQr();
    this.statusMessage.set('');
  }

  private clearQr(): void {
    this.currentToken.set(null);
    this.currentQrDataUrl.set(null);
    this.lastRenderedToken = '';
    this.tokenWindow.set(null);
    this.secondsLeft.set(null);
  }

  private clearSession(): void {
    this.stopRotation();
    this.session.set(null);
    this.batch.set(null);
    this.isPaused.set(false);
    this.consecutiveBatchFailures = 0;
    this.nextBatchAttemptAtMs = 0;
    this.clearQr();
  }

  private cannotContinue(error: unknown): boolean {
    return !this.auth.isAuthenticated() || ENDED_SESSION_CODES.has(apiErrorCode(error) ?? '');
  }

  private serverNowMs(): number {
    return Date.now() + this.serverOffsetMs;
  }

  private rotateMs(): number {
    return (this.batch()?.rotateEverySeconds ?? DEFAULT_ROTATE_SECONDS) * MS_PER_SECOND;
  }

  private prefetchBatchIfDue(): void {
    const sessionId = this.session()?.id;

    if (!sessionId || this.refreshingSessionId === sessionId || Date.now() < this.nextBatchAttemptAtMs) {
      return;
    }

    if (needsNextBatch(this.batch()?.tokens ?? [], this.serverNowMs(), this.rotateMs())) {
      void this.fetchBatch();
    }
  }

  private async fetchBatch(): Promise<void> {
    const currentSession = this.session();

    if (!currentSession || this.refreshingSessionId === currentSession.id) {
      return;
    }

    this.refreshingSessionId = currentSession.id;
    const requestStartedAtMs = Date.now();

    try {
      const batch = await this.kioskService.getQrBatch(currentSession.id);

      if (this.session()?.id !== currentSession.id) {
        return;
      }

      this.serverOffsetMs = estimateServerOffsetMs(batch.serverNow, requestStartedAtMs, Date.now());
      this.batch.set(batch);
      this.consecutiveBatchFailures = 0;
      this.nextBatchAttemptAtMs = Date.now() + batch.rotateEverySeconds * MS_PER_SECOND;
      this.error.set(null);
    } catch (error) {
      if (this.session()?.id !== currentSession.id) {
        return;
      }

      if (this.cannotContinue(error)) {
        this.clearSession();
        this.statusMessage.set('');
        this.error.set(this.getErrorMessage(error));
        return;
      }

      this.consecutiveBatchFailures += 1;
      this.nextBatchAttemptAtMs = Date.now() + retryDelayMs(this.consecutiveBatchFailures);

      if (!this.isPaused()) {
        this.error.set(this.getErrorMessage(error));
      }
    } finally {
      if (this.refreshingSessionId === currentSession.id) {
        this.refreshingSessionId = null;
      }
    }

    await this.renderCurrentToken();
  }

  private async renderCurrentToken(): Promise<void> {
    if (!this.session() || this.isPaused()) {
      return;
    }

    const serverNowMs = this.serverNowMs();
    const rotateMs = this.rotateMs();
    const token = pickTokenForWindow(
      this.batch()?.tokens ?? [],
      serverNowMs,
      rotateMs,
      this.currentToken(),
    );

    if (!token) {
      this.clearQr();
      this.statusMessage.set('Renovando el QR…');
      return;
    }

    const progress = windowProgress(serverNowMs, rotateMs);
    this.secondsLeft.set(progress.secondsLeft);

    if (token.token === this.lastRenderedToken) {
      return;
    }

    this.currentToken.set(token);
    this.lastRenderedToken = token.token;
    // El anillo dura lo que dura la ventana de rotación y arranca completo en cada QR.
    this.tokenWindow.set({ jti: token.jti, durationMs: rotateMs, elapsedMs: progress.elapsedMs });

    const qrDataUrl = await QRCode.toDataURL(buildQrLink(this.pageOrigin, token.token), {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 640,
    });

    if (this.lastRenderedToken !== token.token) {
      return;
    }

    this.currentQrDataUrl.set(qrDataUrl);
    this.statusMessage.set('');
  }

  private getErrorMessage(error: unknown): string {
    return error instanceof Error
      ? error.message
      : 'No se pudo completar la operación del kiosko. Inténtalo de nuevo.';
  }
}
