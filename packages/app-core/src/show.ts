/**
 * What the sheet shows, by kind (M6). (Drawing layers are in layers.ts.) A display setting of this device, not part of the
 * document. Hidden ink and geometry are also out of reach of taps and snapping.
 */
export interface Show {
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

export const DEFAULT_SHOW: Show = {
  ink: true,
  geometry: true,
  mechanism: true,
  measurements: true,
  images: true,
};

export const SHOW_LABELS: readonly { key: keyof Show; label: string }[] = [
  { key: 'ink', label: 'Ink' },
  { key: 'geometry', label: 'Lines and shapes' },
  { key: 'mechanism', label: 'Joints' },
  { key: 'measurements', label: 'Measurements and notes' },
  { key: 'images', label: 'Images' },
];
