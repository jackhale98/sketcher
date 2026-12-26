import { describe, expect, it } from 'vitest';
import { InputRouter, type PointerSample, type RouterHandlers } from '../src/input.ts';

function setup(wantsTap = false) {
  const log: string[] = [];
  const h: RouterHandlers = {
    toolDown: (p) => log.push(`down:${p.kind}`),
    toolMove: (ps) => log.push(`move:${ps.length}`),
    toolUp: (p, r) => log.push(`up:${r}:${p ? 'p' : 'null'}`),
    toolAbort: () => log.push('abort'),
    hover: () => log.push('hover'),
    pan: (dx, dy) => log.push(`pan:${dx},${dy}`),
    zoom: (f) => log.push(`zoom:${f.toFixed(2)}`),
    viewGestureStart: () => {},
    viewGestureUndo: () => log.push('view back'),
    wantsTap: () => wantsTap,
  };
  return { r: new InputRouter(h), log };
}

const ev = (
  id: number,
  kind: PointerSample['kind'],
  x: number,
  y: number,
  t = 0,
  button = 0,
): PointerSample => ({
  id,
  kind,
  x,
  y,
  t,
  pressure: kind === 'pen' ? 0.4 : 0.5,
  button,
});

describe('InputRouter', () => {
  it('one finger draws until a pen is seen, then pans', () => {
    const { r, log } = setup();
    r.down(ev(1, 'touch', 0, 0));
    r.move(ev(1, 'touch', 10, 0));
    r.up(ev(1, 'touch', 10, 0));
    expect(log).toEqual(['down:touch', 'move:1', 'up:up:p']);
    log.length = 0;
    r.down(ev(2, 'pen', 0, 0));
    r.up(ev(2, 'pen', 0, 0));
    log.length = 0;
    r.down(ev(3, 'touch', 0, 0, 1000)); // well after the pen lifted: a finger, not the hand
    r.move(ev(3, 'touch', 12, 5, 1050));
    r.up(ev(3, 'touch', 12, 5, 1100));
    expect(log).toEqual(['pan:12,5']);
  });

  it('palm rejection: the hand just after the pen, near a hovering pen, or palm-sized', () => {
    const { r, log } = setup();
    r.down(ev(1, 'pen', 0, 0, 0));
    r.up(ev(1, 'pen', 0, 0, 100));
    log.length = 0;
    // 300 ms after the lift: the hand still resting.
    r.down(ev(2, 'touch', 50, 50, 400));
    r.move(ev(2, 'touch', 80, 50, 450));
    r.up(ev(2, 'touch', 80, 50, 500));
    // Hovering pen (moves with no button) keeps it so.
    r.move(ev(3, 'pen', 10, 10, 2000));
    r.down(ev(4, 'touch', 50, 50, 2300));
    r.move(ev(4, 'touch', 80, 50, 2350));
    r.up(ev(4, 'touch', 80, 50, 2400));
    expect(log).toEqual(['hover']);
    // Long after: a fingertip pans, a palm-wide contact does not.
    r.down({ ...ev(5, 'touch', 50, 50, 9000), size: 104 });
    r.move({ ...ev(5, 'touch', 80, 50, 9050), size: 104 });
    r.up(ev(5, 'touch', 80, 50, 9100));
    r.down({ ...ev(6, 'touch', 50, 50, 9500), size: 12 });
    r.move({ ...ev(6, 'touch', 70, 50, 9550), size: 12 });
    r.up(ev(6, 'touch', 70, 50, 9600));
    expect(log).toEqual(['hover', 'pan:20,0']);
  });

  it('a wrapper drawing pen ink itself reports the pen: the hand is ignored while it is down', () => {
    const { r, log } = setup();
    r.down(ev(1, 'touch', 0, 0, 0));
    r.notePen(1000, true); // stops the finger gesture
    r.move(ev(1, 'touch', 30, 0, 1050));
    r.down(ev(2, 'touch', 50, 50, 5000)); // still held: the hand
    r.move(ev(2, 'touch', 80, 50, 5050));
    r.notePen(6000, false);
    r.down(ev(3, 'touch', 50, 50, 6300)); // just lifted: still the hand
    r.move(ev(3, 'touch', 80, 50, 6350));
    expect(log).toEqual(['down:touch', 'up:interrupted:null']);
    r.down(ev(4, 'touch', 0, 0, 8000));
    r.move(ev(4, 'touch', 15, 0, 8050));
    expect(log.at(-1)).toBe('pan:15,0');
    // A lift that never comes stops counting after 8 s; a pen event on the page ends it at once.
    r.notePen(10_000, true);
    r.down(ev(5, 'touch', 0, 0, 30_000));
    r.move(ev(5, 'touch', 14, 0, 30_050));
    expect(log.at(-1)).toBe('pan:14,0');
    r.up(ev(5, 'touch', 14, 0, 30_100));
    r.notePen(40_000, true);
    r.up(ev(9, 'pen', 0, 0, 40_100));
    r.down(ev(6, 'touch', 0, 0, 41_000));
    r.move(ev(6, 'touch', 13, 0, 41_050));
    expect(log.at(-1)).toBe('pan:13,0');
  });

  it("'two fingers only': one finger does nothing; two pan and zoom", () => {
    const { r, log } = setup(true);
    r.fingerMode = 'two';
    r.down(ev(1, 'touch', 0, 0, 0));
    r.move(ev(1, 'touch', 30, 0, 50));
    r.up(ev(1, 'touch', 30, 0, 100));
    expect(log).toEqual([]);
    r.down(ev(2, 'touch', 0, 0, 1000));
    r.down(ev(3, 'touch', 100, 0, 1010));
    r.move(ev(3, 'touch', 110, 0, 1050));
    expect(log.some((l) => l.startsWith('pan:') || l.startsWith('zoom:'))).toBe(true);
  });

  it("fingerMode 'always' and 'never' override auto", () => {
    const a = setup();
    a.r.penSeen = true;
    a.r.fingerMode = 'always';
    a.r.down(ev(1, 'touch', 0, 0));
    expect(a.log).toEqual(['down:touch']);
    const n = setup();
    n.r.fingerMode = 'never';
    n.r.down(ev(1, 'touch', 0, 0));
    n.r.move(ev(1, 'touch', 20, 0));
    expect(n.log).toEqual(['pan:20,0']);
  });

  it('ignores touches while the pen is down (palm rejection)', () => {
    const { r, log } = setup();
    r.down(ev(1, 'pen', 0, 0));
    r.down(ev(2, 'touch', 50, 50));
    r.move(ev(2, 'touch', 60, 60));
    r.move(ev(1, 'pen', 5, 0));
    r.up(ev(2, 'touch', 60, 60));
    r.up(ev(1, 'pen', 5, 0));
    expect(log).toEqual(['down:pen', 'move:1', 'up:up:p']);
  });

  it('a second finger turns a young finger stroke into a pinch', () => {
    const { r, log } = setup();
    r.down(ev(1, 'touch', 0, 0, 0));
    r.down(ev(2, 'touch', 100, 0, 50));
    r.move(ev(2, 'touch', 200, 0, 60));
    expect(log).toEqual(['down:touch', 'abort', 'pan:50,0', 'zoom:2.00']);
  });

  it('commits an older finger stroke before pinching', () => {
    const { r, log } = setup();
    r.down(ev(1, 'touch', 0, 0, 0));
    r.down(ev(2, 'touch', 100, 0, 800));
    expect(log).toEqual(['down:touch', 'up:interrupted:null']);
  });

  it('pointer cancel and page hide end the gesture with reason cancel (tool commits)', () => {
    const { r, log } = setup();
    r.down(ev(1, 'pen', 0, 0));
    r.cancel({ id: 1 });
    r.down(ev(2, 'mouse', 0, 0));
    r.interrupt();
    expect(log).toEqual(['down:pen', 'up:cancel:null', 'down:mouse', 'up:cancel:null']);
    expect(r.toolActive).toBe(false);
  });

  it('mouse: middle button and space-drag pan; plain moves hover', () => {
    const { r, log } = setup();
    r.down(ev(1, 'mouse', 0, 0, 0, 1));
    r.move(ev(1, 'mouse', 5, 5));
    r.up(ev(1, 'mouse', 5, 5, 0, 1));
    r.spaceHeld = true;
    r.down(ev(1, 'mouse', 0, 0));
    r.move(ev(1, 'mouse', -3, 2));
    r.up(ev(1, 'mouse', -3, 2));
    r.spaceHeld = false;
    r.move(ev(1, 'mouse', 9, 9));
    expect(log).toEqual(['pan:5,5', 'pan:-3,2', 'hover']);
  });

  it('a finger tap reaches tools that want taps even when fingers pan', () => {
    const { r, log } = setup(true);
    r.penSeen = true;
    r.down(ev(1, 'touch', 10, 10, 0));
    r.up(ev(1, 'touch', 11, 10, 120));
    expect(log).toEqual(['down:touch', 'up:up:p']);
  });

  it('passes coalesced samples through', () => {
    const { r, log } = setup();
    r.down(ev(1, 'pen', 0, 0));
    r.move(ev(1, 'pen', 3, 0), [ev(1, 'pen', 1, 0), ev(1, 'pen', 2, 0), ev(1, 'pen', 3, 0)]);
    expect(log).toEqual(['down:pen', 'move:3']);
  });
});

describe('palm rejection after a pen stroke the system cancelled', () => {
  const stroke = (r: InputRouter, ms: number) => {
    r.down(ev(1, 'pen', 0, 0, 0));
    for (let t = 10; t <= ms; t += 10) r.move(ev(1, 'pen', t / 10, 0, t));
  };

  it('ignores the hand just after it, however long the stroke was', () => {
    const { r, log } = setup();
    r.fingerMode = 'always';
    stroke(r, 2000);
    r.cancel({ id: 1 });
    log.length = 0;
    r.down(ev(2, 'touch', 5, 5, 2010));
    r.up(ev(2, 'touch', 5, 5, 2050));
    expect(log).toEqual([]);
    // Later the finger draws again.
    r.down(ev(3, 'touch', 5, 5, 2700));
    expect(log).toEqual(['down:touch']);
  });

  it('counts from the cancel when the pen was held still before it', () => {
    const { r, log } = setup();
    r.fingerMode = 'always';
    stroke(r, 100);
    r.cancel({ id: 1, t: 3000 });
    log.length = 0;
    r.down(ev(2, 'touch', 5, 5, 3010));
    expect(log).toEqual([]);
  });
});

describe('pen and fingers on an iPad', () => {
  /** A pen stroke that ends at `t`. */
  const wrote = (r: InputRouter, t: number) => {
    r.down(ev(1, 'pen', 0, 0, t - 100));
    r.up(ev(1, 'pen', 0, 0, t));
  };
  const finger = (id: number, x: number, y: number, t: number, size = 42) => ({
    ...ev(id, 'touch', x, y, t),
    size,
  });

  it.each([42, 63, 83])('fingertips %i px wide pan and pinch after the pen was used', (size) => {
    const { r, log } = setup();
    wrote(r, 0);
    log.length = 0;
    r.down(finger(2, 0, 0, 1000, size));
    r.move(finger(2, 20, 0, 1050, size));
    r.down(finger(3, 120, 0, 1100, size));
    r.move(finger(3, 220, 0, 1150, size));
    expect(log).toEqual(['pan:20,0', 'pan:50,0', 'zoom:2.00']);
  });

  it('two fingers landing together pinch right after the pen lifts, or near a hovering pen', () => {
    for (const hover of [false, true]) {
      const { r, log } = setup();
      wrote(r, 0);
      if (hover) r.move(ev(9, 'pen', 5, 5, 200));
      log.length = 0;
      r.down(finger(2, 0, 0, 300));
      r.down(finger(3, 100, 0, 350));
      r.move(finger(3, 108, 0, 380)); // so near the pen, a small move may be the hand settling
      expect(log).toEqual([]);
      r.move(finger(3, 200, 0, 400));
      expect(log).toEqual(['pan:50,0', 'zoom:2.00']);
    }
  });

  it('the hand near the pen is not a pinch: contacts apart in time, three of them, or a palm', () => {
    const { r, log } = setup();
    wrote(r, 0);
    log.length = 0;
    r.down(finger(2, 0, 0, 100));
    r.down(finger(3, 100, 0, 400));
    r.move(finger(3, 200, 0, 420));
    wrote(r, 2000);
    log.length = 0;
    r.down(finger(4, 0, 0, 2100));
    r.down(finger(5, 100, 0, 2110));
    r.down(finger(6, 60, 60, 2120));
    r.move(finger(4, 50, 0, 2150));
    r.move(finger(5, 200, 0, 2150));
    wrote(r, 4000);
    log.length = 0;
    r.down(finger(7, 0, 0, 4100));
    r.down(finger(8, 100, 0, 4110, 125));
    r.move(finger(7, 50, 0, 4150));
    r.move(finger(8, 200, 0, 4150));
    expect(log).toEqual([]);
  });

  it('where a wrapper turns pinchNearPen off, touches near the pen are always the hand', () => {
    const { r, log } = setup();
    r.pinchNearPen = false;
    wrote(r, 0);
    log.length = 0;
    r.down(finger(2, 0, 0, 100));
    r.down(finger(3, 100, 0, 110));
    r.move(finger(3, 200, 0, 150));
    expect(log).toEqual([]);
  });

  it('a hand resting on the screen does not nudge the view', () => {
    const { r, log } = setup();
    r.penSeen = true;
    r.down(finger(2, 0, 0, 1000));
    r.move(finger(2, 5, 3, 1100));
    r.down(finger(3, 60, 0, 1200));
    r.move(finger(3, 62, 2, 1300));
    r.move(finger(2, 6, 4, 1400));
    r.up(finger(2, 6, 4, 2000));
    r.move(finger(3, 60, 2, 2100));
    expect(log).toEqual([]);
  });

  it('a hand landing just before the pen leaves nothing: no mark, no pan or zoom', () => {
    // Before any pen, when a finger draws.
    const a = setup();
    a.r.down(finger(2, 0, 0, 0));
    a.r.move(finger(2, 5, 0, 50));
    a.r.down(ev(1, 'pen', 40, 0, 200));
    expect(a.log).toEqual(['down:touch', 'move:1', 'abort', 'down:pen']);
    // Later: the view it moved goes back, also when the system took the touch away first.
    for (const cancelled of [false, true]) {
      const { r, log } = setup();
      r.penSeen = true;
      r.down(finger(2, 0, 0, 1000));
      r.move(finger(2, 12, 0, 5000));
      if (cancelled) r.cancel({ id: 2, t: 5050 });
      r.down(ev(1, 'pen', 40, 0, 5100));
      expect(log).toEqual(['pan:12,0', 'view back', 'down:pen']);
    }
  });

  it('a pan that was meant stays: lifted before the pen lands, or going on for a while', () => {
    const { r, log } = setup();
    r.penSeen = true;
    r.down(finger(2, 0, 0, 1000));
    r.move(finger(2, 80, 0, 1100));
    r.up(finger(2, 80, 0, 1150));
    wrote(r, 1400);
    r.down(finger(3, 0, 0, 3000));
    r.move(finger(3, 30, 0, 3100));
    r.move(finger(3, 60, 0, 3900));
    r.down(ev(4, 'pen', 0, 0, 4000));
    expect(log).not.toContain('view back');
  });

  it('a pinch that takes over from a finger stroke starts from where the finger is', () => {
    const { r, log } = setup();
    r.down(finger(1, 0, 0, 0));
    r.move(finger(1, 100, 0, 400));
    r.down(finger(2, 200, 0, 500));
    log.length = 0;
    r.move(finger(1, 90, 0, 550));
    expect(log).toEqual(['pan:-5,0', 'zoom:1.10']);
  });
});
