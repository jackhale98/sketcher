/**
 * Layer visibility (M6): what the sheet shows. A display setting of this device, not part of the
 * document. Hidden ink and geometry are also out of reach of taps and snapping.
 */
export interface Layers {
  /** Freehand strokes. */
  ink: boolean;
  /** Lines, circles, arcs and points. */
  geometry: boolean;
  /** Joint symbols, ground marks and study paths. */
  mechanism: boolean;
  /** Measurements and notes. */
  measurements: boolean;
  /** Image underlays. */
  images: boolean;
}

export const DEFAULT_LAYERS: Layers = {
  ink: true,
  geometry: true,
  mechanism: true,
  measurements: true,
  images: true,
};

export const LAYER_LABELS: readonly { key: keyof Layers; label: string }[] = [
  { key: 'ink', label: 'Ink' },
  { key: 'geometry', label: 'Lines and shapes' },
  { key: 'mechanism', label: 'Joints' },
  { key: 'measurements', label: 'Measurements and notes' },
  { key: 'images', label: 'Images' },
];
