import type { Page } from '@playwright/test';

/**
 * A small accessibility audit run in the page (no extra dependency): names, contrast, target sizes
 * and overflow of what is on screen now. Each finding is a short line naming the element.
 */
export async function audit(page: Page, opts: { minTarget?: number } = {}): Promise<string[]> {
  return page.evaluate((minTarget) => {
    const out: string[] = [];
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
      // Under an open modal dialog only the dialog counts.
      const modal = document.querySelector('dialog[open]');
      if (modal && !modal.contains(el)) return false;
      return true;
    };
    const describe = (el: Element) => {
      const id = el.getAttribute('data-testid');
      const t = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30);
      return `<${el.tagName.toLowerCase()}${id ? ` data-testid=${id}` : ''}>${t ? ` "${t}"` : ''}`;
    };
    const name = (el: Element): string => {
      const by = el.getAttribute('aria-labelledby');
      if (by)
        return by
          .split(/\s+/)
          .map((i) => document.getElementById(i)?.textContent ?? '')
          .join(' ')
          .trim();
      const a = el.getAttribute('aria-label');
      if (a) return a.trim();
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement
      ) {
        if (el.labels && el.labels.length)
          return [...el.labels]
            .map((l) => l.textContent ?? '')
            .join(' ')
            .trim();
        if (el instanceof HTMLInputElement && (el.type === 'button' || el.type === 'submit')) return el.value;
        return (el.getAttribute('title') ?? el.getAttribute('placeholder') ?? '').trim();
      }
      const text = (el.textContent ?? '').trim();
      if (text) return text;
      const img = el.querySelector('img[alt], svg[aria-label]');
      if (img) return (img.getAttribute('alt') ?? img.getAttribute('aria-label') ?? '').trim();
      return (el.getAttribute('title') ?? '').trim();
    };
    const controls = [
      ...document.querySelectorAll(
        'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=option], [role=slider], [role=switch]',
      ),
    ].filter(visible);
    for (const el of controls) {
      if (!name(el)) out.push(`no name: ${describe(el)}`);
      // A control inside a label row is tapped through the row.
      const r = (el.closest('label') ?? el).getBoundingClientRect();
      const inline = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
      if (
        !inline &&
        minTarget &&
        (r.width < minTarget || r.height < minTarget) &&
        !(el as HTMLElement).closest('[data-a11y-small-ok]')
      )
        out.push(`small target ${Math.round(r.width)}×${Math.round(r.height)}: ${describe(el)}`);
    }
    // Contrast of text against what is behind it (solid backgrounds only).
    const rgb = (c: string) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = '1'] = m[1]!.split(/[ ,/]+/).filter(Boolean);
      return { r: +r!, g: +g!, b: +b!, a: +a };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el: Element | null): { r: number; g: number; b: number } => {
      for (let e = el; e; e = e.parentElement) {
        const c = rgb(getComputedStyle(e).backgroundColor);
        if (c && c.a > 0.9) return c;
      }
      return { r: 255, g: 255, b: 255 };
    };
    const seen = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !(n.textContent ?? '').trim() || !visible(el)) continue;
      if (el.closest('[aria-hidden=true], svg, canvas')) continue;
      const cs = getComputedStyle(el);
      const fg = rgb(cs.color);
      if (!fg) continue;
      const bg = bgOf(el);
      const f = {
        r: fg.r * fg.a + bg.r * (1 - fg.a),
        g: fg.g * fg.a + bg.g * (1 - fg.a),
        b: fg.b * fg.a + bg.b * (1 - fg.a),
      };
      const [l1, l2] = [lum(f), lum(bg)].sort((a, b) => b - a);
      const ratio = (l1! + 0.05) / (l2! + 0.05);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      const disabled = el.closest('button:disabled, [aria-disabled=true]');
      if (ratio < need && !disabled) {
        const key = `${cs.color}|${size}|${describe(el)}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(
            `contrast ${ratio.toFixed(2)} < ${need} (${cs.color} on rgb(${bg.r},${bg.g},${bg.b}), ${size}px): ${describe(el)}`,
          );
        }
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1)
      out.push(`page wider than the screen: ${document.documentElement.scrollWidth} > ${innerWidth}`);
    return out;
  }, opts.minTarget ?? 0);
}
