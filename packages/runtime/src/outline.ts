import { type Affine, type OutlineAttachment, type RGBA, parseHex } from "@openbone/core";
import type { DrawItem, Slot } from "./skeleton.ts";

/** An outline attachment met while building the draw list: it covers the items from `from` up to `to`. */
export interface ActiveOutline {
  slot: Slot;
  att: OutlineAttachment;
  /** Attachment fade factor (1 = fully shown). */
  fade: number;
  from: number;
  /** One past the last covered item; null while its end slot hasn't been drawn. */
  to: number | null;
}

/** Vertices in one outline item at most (unless a single copy has more), so every renderer's batch can hold it. */
export const OUTLINE_MAX_VERTICES = 16384;

/** Copies on one circle: `n` directions starting at `start` turns. */
const ring = (out: number[], radius: number, n: number, start: number) => {
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * ((i + start) / n);
    out.push(Math.cos(a) * radius, Math.sin(a) * radius);
  }
};

/** Where the copies of an outline `width` thick go: 16 on the edge, 8 halfway for parts thinner than the outline. */
export function outlineOffsets(width: number): number[] {
  const out: number[] = [];
  ring(out, width, 16, 0);
  ring(out, width / 2, 8, 0.5);
  return out;
}

/** Where the copies of a glow go: four circles of 12, from the outline's edge out to `width + glow`. */
export function glowOffsets(width: number, glow: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= 4; k++) ring(out, width + (glow * k) / 4, 12, k % 2 ? 0 : 0.5);
  return out;
}

/** Alpha of one copy, so that the copies that overlap in the middle of the band add up to about `a`. */
export const outlineCopyAlpha = (a: number) => (a >= 1 ? 1 : 1 - (1 - a) ** (1 / 5));
export const glowCopyAlpha = (a: number) => 1 - (1 - 0.8 * Math.min(1, a)) ** (1 / 24);

/**
 * Flat-coloured copies of one item, moved by `offsets` (x, y pairs, world units). The two-colour tint with equal light
 * and dark colours paints the picture's shape in that colour, so renderers need nothing new.
 */
function copies(o: ActiveOutline, it: DrawItem, offsets: number[], rgb: RGBA, alpha: number, out: DrawItem[]) {
  if (!(alpha > 0)) return;
  const n = it.vertices.length;
  const count = offsets.length / 2;
  const per = Math.max(1, Math.floor(OUTLINE_MAX_VERTICES / (n / 2)));
  for (let start = 0; start < count; start += per) {
    const k = Math.min(per, count - start);
    const vertices = new Float32Array(n * k);
    const uvs = new Float32Array(n * k);
    const indices = new Uint16Array(it.indices.length * k);
    for (let c = 0; c < k; c++) {
      const dx = offsets[(start + c) * 2];
      const dy = offsets[(start + c) * 2 + 1];
      for (let i = 0; i < n; i += 2) {
        vertices[c * n + i] = it.vertices[i] + dx;
        vertices[c * n + i + 1] = it.vertices[i + 1] + dy;
      }
      uvs.set(it.uvs, c * n);
      for (let i = 0; i < it.indices.length; i++) indices[c * it.indices.length + i] = it.indices[i] + (c * n) / 2;
    }
    out.push({
      slot: o.slot,
      attachment: o.att,
      image: it.image,
      texture: it.texture,
      ...(it.textureRect ? { textureRect: it.textureRect } : {}),
      vertices,
      uvs,
      indices,
      color: [rgb[0], rgb[1], rgb[2], alpha],
      dark: [rgb[0], rgb[1], rgb[2], 1],
      blend: o.slot.data.blend,
      ...(it.clip ? { clip: it.clip } : {}),
      outline: { slot: it.slot, offsets: new Float32Array(offsets.slice(start * 2, (start + k) * 2)) },
    });
  }
}

/** Only pictures and filled shapes drawn with normal blending get an outline (not light effects, particles or text). */
const outlined = (it: DrawItem) => it.blend === "normal" && !it.particles && !it.text && it.color[3] > 0 && it.indices.length > 0;

const mulColor = (a: RGBA, b: RGBA): RGBA => [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3] * b[3]];

const scaleOf = (m: Affine) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

/** The draw list with every outline's copies put behind the items it covers (at the outline slot's place). */
export function insertOutlines(items: DrawItem[], outlines: ActiveOutline[]): DrawItem[] {
  const out: DrawItem[] = [];
  let done = 0;
  for (const o of outlines) {
    while (done < o.from) out.push(items[done++]);
    const scale = scaleOf(o.slot.bone.world);
    const width = Math.max(0, o.att.width) * scale;
    const glow = Math.max(0, o.att.glow ?? 0) * scale;
    const group = o.att.slots;
    const covered = items.slice(o.from, o.to ?? items.length).filter((it) => outlined(it) && (!group || group.includes(it.slot.data.id)));
    // A shape's own stroke reaches past its edge: start from there.
    const edge = (it: DrawItem) => (it.stroke && it.stroke.width > 0 && it.stroke.color[3] > 0 ? it.stroke.width / 2 : 0);
    if (glow > 0) {
      const c = mulColor(o.slot.color, parseHex(o.att.glowColor ?? o.att.color));
      for (const it of covered) copies(o, it, glowOffsets(width + edge(it), glow), c, glowCopyAlpha(c[3] * o.fade * it.color[3]), out);
    }
    if (width > 0) {
      const c = mulColor(o.slot.color, parseHex(o.att.color));
      for (const it of covered) copies(o, it, outlineOffsets(width + edge(it)), c, outlineCopyAlpha(c[3] * o.fade * it.color[3]), out);
    }
  }
  while (done < items.length) out.push(items[done++]);
  return out;
}
