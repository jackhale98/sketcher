/**
 * Service worker registration with an explicit update prompt (plan §17.4): a new build is
 * never activated behind the user's back, and the user can always pull the newest build.
 */
import { registerSW } from 'virtual:pwa-register';

class PwaState {
  needRefresh = $state(false);
  offlineReady = $state(false);
  supported = $state(typeof navigator !== 'undefined' && 'serviceWorker' in navigator);
  lastCheck = $state<string | null>(null);
  private updateSW: ((reload?: boolean) => Promise<void>) | null = null;
  private registration: ServiceWorkerRegistration | undefined;

  start() {
    if (!this.supported) return;
    this.updateSW = registerSW({
      immediate: true,
      onNeedRefresh: () => (this.needRefresh = true),
      onOfflineReady: () => (this.offlineReady = true),
      // Some hosts (sandboxed previews, private modes) refuse service workers: run online-only.
      onRegisterError: () => (this.supported = false),
      onRegisteredSW: (_url, reg) => {
        this.registration = reg;
        if (reg?.active) this.offlineReady = true;
      },
    });
  }

  /** What the last check or update did, in words (shown next to the buttons). */
  status = $state<string | null>(null);
  busy = $state(false);

  /** What must be finished before the page reloads (the open sketch saved). */
  beforeReload: (() => Promise<void>) | null = null;

  /** Activate the waiting service worker and reload; reload anyway if the browser does not. */
  async applyUpdate() {
    this.busy = true;
    this.status = 'Updating…';
    await this.beforeReload?.();
    try {
      await this.updateSW?.(true);
    } catch {
      /* fall through to a plain reload */
    }
    setTimeout(() => location.reload(), 1500);
  }

  dismiss() {
    this.needRefresh = false;
  }

  /** Ask the browser to check for a newer build now, and say what it found. */
  async checkNow() {
    const reg = this.registration;
    if (!reg) {
      this.status = 'Updates are not available here (the app is not installed for offline use yet).';
      return;
    }
    this.busy = true;
    this.status = 'Checking…';
    try {
      await reg.update();
      this.lastCheck = new Date().toLocaleTimeString();
      const incoming = reg.installing;
      if (reg.waiting) this.needRefresh = true;
      if (this.needRefresh) this.status = 'A new build is ready: reload to use it.';
      else if (incoming) {
        this.status = 'Downloading the new build…';
        incoming.addEventListener('statechange', () => {
          if (incoming.state === 'installed') {
            this.needRefresh = true;
            this.status = 'A new build is ready: reload to use it.';
          } else if (incoming.state === 'redundant')
            this.status = 'The new build failed to download. Try again.';
        });
      } else this.status = `Up to date (checked ${this.lastCheck}).`;
    } catch {
      this.status = 'Could not reach the server to check (offline?).';
    } finally {
      this.busy = false;
    }
  }
}

export const pwa = new PwaState();
