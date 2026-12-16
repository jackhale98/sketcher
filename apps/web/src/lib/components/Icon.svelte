<script lang="ts" module>
  // Line icons, 24×24 viewBox, drawn with currentColor. Own set: no icon dependency.
  export const ICONS = {
    select: 'M5 3l13 8-6 1.5L9.5 19z',
    pen: 'M4 20c3-1 5-3 7-6s4-7 6-9c1-1 3 0 2 2-2 3-6 6-9 9-2 2-4 3-6 4z',
    line: 'M5 19L19 5',
    circle: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0z',
    arc: 'M4 19A15 15 0 0 1 19 4',
    erase: 'M8 20h12M4.5 14.5l8-8a2 2 0 0 1 3 0l3 3a2 2 0 0 1 0 3l-6.5 6.5H9z',
    calibrate: 'M3 15l12-12 6 6-12 12zM7 11l2 2M10 8l2 2M13 5l2 2',
    undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
    redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
    fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    menu: 'M4 7h16M4 12h16M4 17h16',
    trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
    close: 'M6 6l12 12M18 6L6 18',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    measure: 'M3 12h18M3 8v8M21 8v8M6.5 10L4 12l2.5 2M17.5 10L20 12l-2.5 2',
    suggest:
      'M4 20l9-9M15 3l1.2 2.8L19 7l-2.8 1.2L15 11l-1.2-2.8L11 7l2.8-1.2zM19 13l.7 1.3L21 15l-1.3.7L19 17l-.7-1.3L17 15l1.3-.7z',
    joint: 'M3 20l7-7M14 10l7-7M12 9.5a2.5 2.5 0 1 0 0.01 0zM9 21l2-2M5 21l2-2M3 19l2-2',
    pick: 'M12 3v4M12 17v4M3 12h4M17 12h4M12 9a3 3 0 1 0 0.01 0z',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h0.01M4 12h0.01M4 18h0.01',
    part: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h0.01',
    play: 'M8 5l11 7-11 7z',
    pause: 'M8 5v14M16 5v14',
    prev: 'M15 6l-6 6 6 6',
    next: 'M9 6l6 6-6 6',
    eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9a3 3 0 1 0 0.01 0z',
    eyeOff: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM4 4l16 16',
    lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
    unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
    layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5',
    up: 'M6 15l6-6 6 6',
    down: 'M6 9l6 6 6-6',
    more: 'M5 12h0.01M12 12h0.01M19 12h0.01',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    pencil: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
    lasso: 'M12 4c5 0 9 2.2 9 5.5S17 15 12 15s-9-2.2-9-5.5S7 4 12 4zM7 14c-1.5 1.5-1.5 4 0 5s3 0 3-2',
    shapes: 'M3 19L11 5M15 19a4.5 4.5 0 1 0 0.01 0z',
    grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    origin: 'M12 3v5M12 16v5M3 12h5M16 12h5M12 9.5a2.5 2.5 0 1 0 0.01 0z',
    chevron: 'M6 9l6 6 6-6',
    refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5',
    right: 'M9 6l6 6-6 6',
    back: 'M15 6l-6 6 6 6',
    search: 'M11 5a6 6 0 1 0 0.01 0zM20 20l-4.5-4.5',
    upload: 'M12 15V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    gear: 'M12 9a3 3 0 1 0 0.01 0zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
    ground: 'M12 4v9M6 13l6 7 6-7M3 21h18',
    slide: 'M3 15h18M8 8h8v5H8z',
    cam: 'M12 21c-5 0-8-3.5-8-7.5S7.5 5 12 5s8 3.5 8 8.5S17 21 12 21zM12 13h0.01M12 1v4',
    drive: 'M8 7a5 5 0 1 0 0.01 0zM18 9.5a3 3 0 1 0 0.01 0z',
    rope: 'M15.5 3a3.5 3.5 0 1 0 0.01 0zM5 3v18M19 6.5v8.5M16.5 15h5v5h-5z',
    pin: 'M3 21l6-6M15 9l6-6M12 9.5a2.5 2.5 0 1 0 0.01 0z',
  } as const;
  export type IconName = keyof typeof ICONS;
</script>

<script lang="ts">
  let { name, size = 22 }: { name: IconName; size?: number } = $props();
</script>

<svg
  viewBox="0 0 24 24"
  width={size}
  height={size}
  fill="none"
  stroke="currentColor"
  stroke-width="1.7"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={ICONS[name]} />
</svg>
