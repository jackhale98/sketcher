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

  /** Activate the waiting service worker and reload. */
  async applyUpdate() {
    await this.updateSW?.(true);
  }

  dismiss() {
    this.needRefresh = false;
  }

  /** Ask the browser to check for a newer build now. */
  async checkNow() {
    await this.registration?.update();
    this.lastCheck = new Date().toLocaleTimeString();
  }
}

export const pwa = new PwaState();
