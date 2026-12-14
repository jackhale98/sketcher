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
    r.down(ev(3, 'touch', 0, 0));
    r.move(ev(3, 'touch', 12, 5));
    r.up(ev(3, 'touch', 12, 5, 100));
    expect(log).toEqual(['pan:12,5']);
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
