/** Wide screens (tablets and up) get the side rail and floating panels; phones the bottom bar. */
export const WIDE_QUERY = '(min-width: 720px)';

class Viewport {
  wide = $state(true);
  constructor() {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(WIDE_QUERY);
    this.wide = mq.matches;
    mq.addEventListener('change', (e) => (this.wide = e.matches));
  }
}

export const viewport = new Viewport();
