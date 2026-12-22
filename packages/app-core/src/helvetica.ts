/**
 * Text in the exports: what the base-14 Helvetica can show (WinAnsi, the PDF's encoding) and how
 * wide it comes out, so a page can leave room for it.
 */

/** Helvetica advance widths (1/1000 em) for ASCII 32–126. */
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278,
  500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469,
  556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** WinAnsi 0x80–0x9F, where it differs from Latin-1: code and advance width. */
const EXTRA: Record<string, readonly [number, number]> = {
  '€': [0x80, 556],
  '‚': [0x82, 222],
  ƒ: [0x83, 556],
  '„': [0x84, 333],
  '…': [0x85, 1000],
  '†': [0x86, 556],
  '‡': [0x87, 556],
  ˆ: [0x88, 333],
  '‰': [0x89, 1000],
  Š: [0x8a, 667],
  '‹': [0x8b, 333],
  Œ: [0x8c, 1000],
  Ž: [0x8e, 611],
  '‘': [0x91, 222],
  '’': [0x92, 222],
  '“': [0x93, 333],
  '”': [0x94, 333],
  '•': [0x95, 350],
  '–': [0x96, 556],
  '—': [0x97, 1000],
  '˜': [0x98, 333],
  '™': [0x99, 1000],
  š: [0x9a, 500],
  '›': [0x9b, 333],
  œ: [0x9c, 944],
  ž: [0x9e, 500],
  Ÿ: [0x9f, 667],
};

/** Latin-1 characters whose width is not that of the letter under their accent. */
const WIDE: Record<string, number> = {
  '¡': 333,
  '¦': 260,
  '¨': 333,
  '©': 737,
  ª: 370,
  '¬': 584,
  '®': 737,
  '¯': 333,
  '°': 400,
  '±': 584,
  '²': 333,
  '³': 333,
  '´': 333,
  '¶': 537,
  '·': 278,
  '¸': 333,
  '¹': 333,
  º: 365,
  '¼': 834,
  '½': 834,
  '¾': 834,
  '¿': 611,
  Æ: 1000,
  Ð: 722,
  '×': 584,
  Ø: 778,
  Þ: 667,
  ß: 611,
  æ: 889,
  '÷': 584,
  ø: 611,
};

/** Written another way where WinAnsi has no such character. */
const SPELLED: Record<string, string> = { '−': '-', '≥': '>=', '≤': '<=', '≈': '~' };

/** One character as the page shows it: its code in WinAnsi and its width. */
function* glyphs(s: string): Generator<{ code: number; width: number }> {
  // Composed, so that "é" typed as "e" and an accent is one letter.
  for (const c of s.normalize('NFC')) {
    const k = c.codePointAt(0)!;
    const x = EXTRA[c];
    if (k >= 32 && k <= 126) yield { code: k, width: HELV[k - 32]! };
    else if (x) yield { code: x[0], width: x[1] };
    else if (/\s/.test(c)) yield { code: 32, width: 278 };
    else if (k > 0xa0 && k <= 0xff) {
      const base = c.normalize('NFD').charCodeAt(0);
      yield { code: k, width: WIDE[c] ?? (base <= 126 ? HELV[base - 32]! : 556) };
    } else if (SPELLED[c]) yield* glyphs(SPELLED[c]);
    else {
      // A letter Helvetica lacks only the accent of ("ő") goes without it; the rest is unknown.
      const base = c.normalize('NFD').charCodeAt(0);
      const code = base > 32 && base <= 126 ? base : 63;
      yield { code, width: HELV[code - 32]! };
    }
  }
}

/** The inside of a PDF string in WinAnsi, ASCII only: codes above 126 are octal escapes. */
export function pdfText(s: string): string {
  let out = '';
  for (const { code } of glyphs(s)) {
    const c = String.fromCharCode(code);
    if (code > 126) out += `\\${code.toString(8)}`;
    else out += c === '(' || c === ')' || c === '\\' ? `\\${c}` : c;
  }
  return out;
}

/** Width of `s` set in Helvetica at `size`, in the unit of `size`. */
export function textWidth(s: string, size: number): number {
  let w = 0;
  for (const g of glyphs(s)) w += g.width;
  return (w * size) / 1000;
}
