/**
 * What the page receives from the pen and fingers, for the Supernote wrapper's settings line
 * (ADR-010 spike): when taps do not act, this says whether they arrive and how they end.
 */
interface Gesture {
  type: string;
  tool: string;
  x0: number;
  y0: number;
  t0: number;
  moved: number;
}

class InputDiag {
  downs = new Map<string, number>();
  pageDowns = 0;
  anywhere(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') this.pageDowns++;
  }
  cancels = 0;
  last = $state('');
  private open = new Map<number, Gesture>();

  down(e: PointerEvent, tool: string): void {
    this.downs.set(e.pointerType, (this.downs.get(e.pointerType) ?? 0) + 1);
    this.open.set(e.pointerId, {
      type: e.pointerType,
      tool,
      x0: e.clientX,
      y0: e.clientY,
      t0: e.timeStamp,
      moved: 0,
    });
  }
  move(e: PointerEvent): void {
    const g = this.open.get(e.pointerId);
    if (g) g.moved = Math.max(g.moved, Math.hypot(e.clientX - g.x0, e.clientY - g.y0));
  }
  end(e: PointerEvent, how: 'up' | 'cancel'): void {
    const g = this.open.get(e.pointerId);
    if (how === 'cancel') this.cancels++;
    if (!g) return;
    this.open.delete(e.pointerId);
    this.last = `${g.type} ${how} with ${g.tool}, ${Math.round(e.timeStamp - g.t0)} ms, moved ${g.moved.toFixed(1)} px`;
  }
  text(): string {
    const d = [...this.downs].map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
    return `Page input: ${this.pageDowns} pen or finger downs anywhere; on the drawing ${d}, ${this.cancels} cancelled.${this.last ? ` Last on the drawing: ${this.last}.` : ''}`;
  }
}

export const inputDiag = new InputDiag();
