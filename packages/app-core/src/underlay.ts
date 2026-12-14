/**
 * Image underlays (plan §6.2): reference images with their own transform. Image pixel (0,0) is the
 * top-left corner and image y runs down; the transform places that corner at (x, y) in the world,
 * rotated by theta, at metresPerImagePx.
 */

import type { ProjectDocument, Underlay } from '@mechsketch/schema';
import type { Command } from './commands.ts';
import type { Point, ViewTransform } from './coords.ts';
import { dist, scaleAbout } from './geometry.ts';
import { ulid } from './ids.ts';

export function imageToWorld(u: Underlay, ix: number, iy: number): Point {
  const t = u.transform;
  const c = Math.cos(t.theta);
  const s = Math.sin(t.theta);
  const lx = ix * t.metresPerImagePx;
  const ly = -iy * t.metresPerImagePx;
  return { x: t.x + c * lx - s * ly, y: t.y + s * lx + c * ly };
}

export function worldToImage(u: Underlay, p: Point): Point {
  const t = u.transform;
  const c = Math.cos(t.theta);
  const s = Math.sin(t.theta);
  const dx = p.x - t.x;
  const dy = p.y - t.y;
  return { x: (c * dx + s * dy) / t.metresPerImagePx, y: -(-s * dx + c * dy) / t.metresPerImagePx };
}

export function underlayCorners(u: Underlay): [Point, Point, Point, Point] {
  const { width: w, height: h } = u.imageSize;
  return [imageToWorld(u, 0, 0), imageToWorld(u, w, 0), imageToWorld(u, w, h), imageToWorld(u, 0, h)];
}

export function pointInUnderlay(u: Underlay, p: Point): boolean {
  const q = worldToImage(u, p);
  return q.x >= 0 && q.y >= 0 && q.x <= u.imageSize.width && q.y <= u.imageSize.height;
}

/** Topmost visible underlay under p (last drawn wins). */
export function underlayAt(doc: ProjectDocument, p: Point): Underlay | null {
  for (let i = doc.underlays.length - 1; i >= 0; i--) {
    const u = doc.underlays[i]!;
    if (!u.hidden && pointInUnderlay(u, p)) return u;
  }
  return null;
}

/** A new underlay centred in the view, filling about 60% of it. */
export function newUnderlay(
  view: ViewTransform,
  blobId: string,
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp',
  width: number,
  height: number,
  name?: string,
): Underlay {
  const mpp = view.metresPerCssPx / view.zoom;
  const fit = Math.min((0.6 * view.width) / width, (0.6 * view.height) / height);
  const metresPerImagePx = fit * mpp;
  return {
    id: ulid(),
    ...(name ? { name: name.slice(0, 200) } : {}),
    source: { kind: 'blob', blobId, mediaType },
    imageSize: { width, height },
    transform: {
      x: view.centerX - (width * metresPerImagePx) / 2,
      y: view.centerY + (height * metresPerImagePx) / 2,
      theta: 0,
      metresPerImagePx,
    },
    opacity: 0.5,
    locked: false,
    hidden: false,
  };
}

/** Scale an underlay about world point a so that a→b measures `realLength`; marks it calibrated. */
export function calibrateUnderlayCommand(
  doc: ProjectDocument,
  id: string,
  a: Point,
  b: Point,
  realLength: number,
): Command | null {
  const u = doc.underlays.find((x) => x.id === id);
  const d = dist(a, b);
  if (!u || !(d > 0) || !(realLength > 0)) return null;
  const k = realLength / d;
  const tl = scaleAbout({ x: u.transform.x, y: u.transform.y }, a, k);
  return {
    type: 'replace',
    items: {
      underlays: [
        {
          ...u,
          calibrated: true,
          transform: { ...u.transform, ...tl, metresPerImagePx: u.transform.metresPerImagePx * k },
        },
      ],
    },
  };
}
