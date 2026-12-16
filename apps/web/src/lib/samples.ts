/**
 * Sample projects (M8 task 1): the mechanisms of the landing page, drawn by hand in the app by
 * `e2e/landing-shots.spec.ts` (run with SAMPLES=1) and saved under public/samples/. They are
 * precached, so they open offline, each as a fresh sketch of its own.
 */
export interface Sample {
  /** File under public/samples/. */
  file: string;
  title: string;
  /** One line on what it shows. */
  about: string;
}

export const SAMPLES: readonly Sample[] = [
  {
    file: 'pump-linkage',
    title: 'Pump linkage',
    about: 'A crank, a four-bar and a rod to a sliding block: six bars in all.',
  },
  {
    file: 'quick-return-crank',
    title: 'Quick-return crank',
    about: 'A steady crank; the slotted lever comes back twice as fast as it goes out.',
  },
  {
    file: 'watts-linkage',
    title: "Watt's linkage",
    about: 'Two rocking levers; the middle of the link between them runs almost straight.',
  },
  {
    file: 'scotch-yoke',
    title: 'Scotch yoke',
    about: 'A crank pin in a slot drives the yoke back and forth.',
  },
  {
    file: 'trammel',
    title: 'Trammel',
    about: 'A bar with pins in two crossed slots; its end draws an ellipse.',
  },
  {
    file: 'lazy-tongs',
    title: 'Lazy tongs',
    about: 'Crossed bars: a short push on the handle, a long reach at the far end.',
  },
  {
    file: 'pantograph',
    title: 'Pantograph',
    about: 'The tracer follows a drawn circle; the pencil draws it twice the size.',
  },
  {
    file: 'heart-cam',
    title: 'Heart cam',
    about: 'The rod rises and falls at a steady speed as the cam turns.',
  },
  {
    file: 'gears-and-a-belt',
    title: 'Gears and a belt',
    about: 'Teeth turn one wheel backwards, a belt turns the other forwards.',
  },
  {
    file: 'block-and-tackle',
    title: 'Block and tackle',
    about: 'Pull the rope down and the load comes up half as far.',
  },
  {
    file: 'rack-and-pinion',
    title: 'Rack and pinion',
    about: 'The pinion turns and the rack slides along its guide.',
  },
];

/** The sample file's address, under the app's base. */
export const sampleUrl = (s: Sample, base = import.meta.env.BASE_URL): string =>
  `${base}samples/${s.file}.mechsketch.json`;

/** The file name a title is saved under (the recordings use the same rule). */
export const sampleFile = (title: string): string =>
  title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
