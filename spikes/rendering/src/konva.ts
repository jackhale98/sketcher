// THROWAWAY SPIKE. Konva renderer: one Line per stroke, pan/zoom via stage transform.
import Konva from 'konva';
import type { Renderer, Stroke, View } from './scene.ts';

export function createKonva(host: HTMLElement, strokes: Stroke[]): Renderer {
  const div = document.createElement('div');
  div.style.cssText = 'position:absolute;inset:0';
  host.appendChild(div);
  const stage = new Konva.Stage({ container: div, width: host.clientWidth, height: host.clientHeight });
  const layer = new Konva.Layer();
  stage.add(layer);
  layer.add(new Konva.Rect({ x: -1e6, y: -1e6, width: 2e6, height: 2e6, fill: '#f3f0e8', listening: false }));
  const lines: Konva.Line[] = [];
  strokes.forEach((s, i) => {
    const line = new Konva.Line({
      points: Array.from(s.pts),
      stroke: '#1f1d1a',
      strokeWidth: 1.5,
      strokeScaleEnabled: false,
      lineCap: 'round',
      lineJoin: 'round',
      perfectDrawEnabled: false,
      shadowForStrokeEnabled: false,
      hitStrokeWidth: 8,
      id: String(i),
    });
    lines.push(line);
    layer.add(line);
  });

  function apply(v: View) {
    if (stage.width() !== v.w || stage.height() !== v.h) stage.size({ width: v.w, height: v.h });
    stage.scale({ x: v.k, y: -v.k });
    stage.position({ x: v.w / 2 - v.cx * v.k, y: v.h / 2 + v.cy * v.k });
  }

  return {
    name: 'Konva (Line per stroke)',
    render(v) {
      apply(v);
      layer.draw();
    },
    hitTest(v, sx, sy) {
      apply(v);
      const shape = stage.getIntersection({ x: sx, y: sy });
      return shape && shape instanceof Konva.Line ? Number(shape.id()) : -1;
    },
    destroy() {
      stage.destroy();
      div.remove();
    },
  };
}
