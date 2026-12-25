import { type AtlasData, type AtlasRegion, type OpenBoneDocument, type TextureSampling, apply, buildSpline, premultipliedTextures, regionPageRect, splinePolyline, textureSamplings, unpremultiplyPixels } from "@openbone/core";
import { type ClipRegion, type DrawItem, type Skeleton, type TextContext, drawTextBox, particleDotAlpha } from "@openbone/runtime";

/** Minimal 2D context surface (browser CanvasRenderingContext2D or @napi-rs/canvas SKRSContext2D). */
export type Ctx2D = CanvasRenderingContext2D;

export interface ImageSource {
  width: number;
  height: number;
}
export type ImageResolver = (id: string) => CanvasImageSource | ImageSource | null | undefined;

export interface CanvasRenderOptions {
  /** Artboard → canvas transform (pan/zoom). Default: identity in artboard pixels. */
  view?: { x: number; y: number; zoom: number };
  bones?: boolean;
  /** Draw path attachments (curve, anchors and handles). Defaults to `bones`. */
  paths?: boolean;
  boundingBoxes?: boolean;
  wireframe?: boolean;
  selectedBone?: string | null;
  background?: string | null;
  clear?: boolean;
  /** Per-slot opacity multiplier (editor show/dim/hide): 0 skips the slot. */
  slotAlpha?: (slotId: string) => number;
  /** Called after the art and before the overlays (bounding boxes, paths, bones), e.g. for an editor grid. */
  beforeOverlays?: () => void;
}

const css = (c: number[]) =>
  `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${c[3]})`;

/** Gradient stops approximating the WebGL particle sprite falloff. */
const DOT_STOPS = [0, 0.35, 0.5, 0.65, 0.8, 0.9, 1];

const BLEND: Record<string, GlobalCompositeOperation> = {
  normal: "source-over",
  additive: "lighter",
  multiply: "multiply",
  screen: "screen",
};

/** Straight-alpha copies of premultiplied pages, per source image (shared: editors make a renderer per frame). */
const straightCache = new WeakMap<object, CanvasImageSource>();

/**
 * Browsers: turn a canvas into a decoded <img> in the background. Chrome's 2D canvas samples canvas sources
 * differently from image sources when drawing a scaled sub-rectangle, so pages draw exactly like loose images
 * only from an <img>. Headless (no Image) keeps the canvas.
 */
function asImageLater(c: CanvasImageSource, done: (img: CanvasImageSource) => void) {
  if (typeof Image === "undefined" || typeof URL === "undefined") return;
  const cv = c as unknown as { convertToBlob?: () => Promise<Blob>; toBlob?: (cb: (b: Blob | null) => void) => void };
  const blob = cv.convertToBlob ? cv.convertToBlob() : cv.toBlob ? new Promise<Blob | null>((ok) => cv.toBlob!(ok)) : null;
  if (!blob) return;
  void blob
    .then(async (b) => {
      if (!b) return;
      const img = new Image();
      img.src = URL.createObjectURL(b);
      await img.decode();
      done(img);
    })
    .catch(() => {});
}

/**
 * Canvas2D renderer. Draws textured triangles via per-triangle affine maps, solid shapes as paths.
 * Used by the editor viewport fallback, MCP/CLI headless previews and environments without WebGL.
 */
export class CanvasRenderer {
  constructor(
    public ctx: Ctx2D,
    public images: ImageResolver,
  ) {}

  /** Tinted copies of images, per image and (quantised) colour: drawn instead of the image when a slot is tinted. */
  private tints = new WeakMap<object, Map<string, CanvasImageSource>>();
  /**
   * Convert premultiplied atlas pages back to straight alpha before drawing (a 2D canvas only composites straight
   * alpha). Turn off when the resolver already returns converted sources.
   */
  convertPremultiplied = true;
  private pma = new Set<string>();
  private pmaDoc: OpenBoneDocument | null = null;
  private pmaFilter: OpenBoneDocument["textureFilter"];
  /** Atlas page sampling: a 2D canvas can only switch smoothing off, which it does for nearest magnification. */
  private sampling = new Map<string, TextureSampling>();

  /** The texture to draw for an id: premultiplied pages come back as straight-alpha copies. */
  private source(id: string): CanvasImageSource | null {
    const raw = this.images(id) as CanvasImageSource | null;
    if (!raw || !this.convertPremultiplied || !this.pma.has(id)) return raw;
    const hit = straightCache.get(raw as object);
    if (hit) return hit;
    const out = straightAlphaCopy(raw, (w, h) => this.makeCanvas(w, h)) ?? raw;
    straightCache.set(raw as object, out);
    if (out !== raw) asImageLater(out, (img) => straightCache.set(raw as object, img));
    return out;
  }

  private makeCanvas(w: number, h: number): { getContext(id: "2d"): Ctx2D | null } | null {
    try {
      if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h) as never;
      if (typeof document !== "undefined") return Object.assign(document.createElement("canvas"), { width: w, height: h });
      // Headless (@napi-rs/canvas): a canvas of the same kind as ours.
      const C = (this.ctx.canvas as unknown as { constructor: new (w: number, h: number) => never }).constructor;
      return new C(w, h);
    } catch {
      return null;
    }
  }

  /**
   * The image multiplied by a colour, with its own transparency kept (so a tint never darkens what is behind it).
   * Colours are quantised to 1/64 so a keyed, changing tint reuses a few copies instead of making one per frame.
   */
  private tinted(
    img: CanvasImageSource,
    r: number,
    g: number,
    b: number,
    rect?: { x: number; y: number; width: number; height: number },
    dark?: ArrayLike<number>,
  ): CanvasImageSource | null {
    const q = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 64);
    const dk = dark && (dark[0] > 0 || dark[1] > 0 || dark[2] > 0) ? dark : undefined;
    const key = `${q(r)},${q(g)},${q(b)}${dk ? `/${q(dk[0])},${q(dk[1])},${q(dk[2])}` : ""}${rect ? `@${rect.x},${rect.y},${rect.width},${rect.height}` : ""}`;
    let m = this.tints.get(img as object);
    if (!m) this.tints.set(img as object, (m = new Map()));
    const hit = m.get(key);
    if (hit) return hit;
    const src = img as { naturalWidth?: number; naturalHeight?: number; width: number; height: number };
    // A packed image is tinted on its own (its rect of the page), so it samples exactly like the loose image.
    const w = rect ? rect.width : src.naturalWidth || src.width;
    const h = rect ? rect.height : src.naturalHeight || src.height;
    if (!w || !h) return null;
    const c = this.makeCanvas(w, h);
    const g2 = c?.getContext("2d");
    if (!c || !g2) return null;
    const put = () => (rect ? g2.drawImage(img, rect.x, rect.y, w, h, 0, 0, w, h) : g2.drawImage(img, 0, 0));
    put();
    if (dk) {
      // Two-colour tint: each colour channel maps from dark (at 0) to the slot colour (at 1). Done per pixel, once
      // per colour pair; a cross-origin image can't be read, so it falls back to the plain tint.
      try {
        const data = g2.getImageData(0, 0, w, h);
        const px = data.data;
        const L = [q(r) / 64, q(g) / 64, q(b) / 64];
        const D = [q(dk[0]) / 64, q(dk[1]) / 64, q(dk[2]) / 64];
        for (let i = 0; i < px.length; i += 4) {
          if (!px[i + 3]) continue;
          for (let c = 0; c < 3; c++) px[i + c] = Math.round((D[c] + (L[c] - D[c]) * (px[i + c] / 255)) * 255);
        }
        g2.putImageData(data, 0, 0);
        if (m.size > 24) m.delete(m.keys().next().value!);
        const out = c as unknown as CanvasImageSource;
        m.set(key, out);
        return out;
      } catch {
        /* tainted canvas: plain tint below */
      }
    }
    g2.globalCompositeOperation = "multiply";
    g2.fillStyle = `rgb(${(q(r) / 64) * 255},${(q(g) / 64) * 255},${(q(b) / 64) * 255})`;
    g2.fillRect(0, 0, w, h);
    g2.globalCompositeOperation = "destination-in";
    put();
    if (m.size > 24) m.delete(m.keys().next().value!);
    const out = c as unknown as CanvasImageSource;
    m.set(key, out);
    return out;
  }

  /** Set ctx transform so skeleton space (y-up, origin at doc origin) maps to canvas pixels. */
  private setView(doc: OpenBoneDocument, view = { x: 0, y: 0, zoom: 1 }) {
    const z = view.zoom;
    this.ctx.setTransform(z, 0, 0, -z, view.x + doc.originX * z, view.y + doc.originY * z);
  }

  render(sk: Skeleton, opts: CanvasRenderOptions = {}) {
    const { ctx } = this;
    const doc = sk.doc;
    // The texture filter is a setting edited in place, so it is part of the key.
    if (this.pmaDoc !== doc || this.pmaFilter !== doc.textureFilter) {
      this.pmaDoc = doc;
      this.pmaFilter = doc.textureFilter;
      this.pma = premultipliedTextures(doc);
      this.sampling = textureSamplings(doc);
    }
    const view = opts.view ?? { x: 0, y: 0, zoom: 1 };
    if (opts.clear !== false) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      const bg = opts.background === undefined ? doc.background : opts.background;
      if (bg) {
        ctx.fillStyle = bg;
        ctx.fillRect(view.x, view.y, doc.width * view.zoom, doc.height * view.zoom);
      }
    }
    this.setView(doc, view);
    let clip: ClipRegion | undefined;
    for (const item of sk.drawList()) {
      if (item.clip !== clip) {
        if (clip) ctx.restore();
        clip = item.clip;
        if (clip) {
          // Clip to the mask outline until the next item with a different (or no) mask.
          ctx.save();
          ctx.beginPath();
          const p = clip.polygon;
          for (let i = 0; i < p.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, p[i], p[i + 1]);
          ctx.closePath();
          // Inverse: a huge rectangle around the polygon, filled even-odd, leaves only the outside.
          if (clip.inverse) ctx.rect(-1e7, -1e7, 2e7, 2e7);
          ctx.clip(clip.inverse ? "evenodd" : "nonzero");
        }
      }
      const k = opts.slotAlpha ? opts.slotAlpha(item.slot.data.id) * (item.outline ? opts.slotAlpha(item.outline.slot.data.id) : 1) : 1;
      if (k <= 0) continue;
      this.drawItem(k < 1 ? { ...item, color: [item.color[0], item.color[1], item.color[2], item.color[3] * k] } : item, opts.wireframe ?? false, view.zoom);
    }
    if (clip) ctx.restore();
    if (opts.beforeOverlays) {
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      opts.beforeOverlays();
      ctx.restore();
    }
    if (opts.boundingBoxes) this.drawBoundingBoxes(sk, view.zoom);
    if (opts.paths ?? opts.bones) this.drawPaths(sk, view.zoom);
    if (opts.bones) this.drawBones(sk, view.zoom, opts.selectedBone ?? null);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  private drawItem(it: DrawItem, wireframe: boolean, zoom: number) {
    const { ctx } = this;
    ctx.globalCompositeOperation = BLEND[it.blend] ?? "source-over";
    if (it.image) ctx.imageSmoothingEnabled = this.sampling.get((it.texture ?? it.image).id)?.mag !== "nearest";
    if (it.particles) return this.drawParticles(it);
    if (it.outline && !this.inLayer && this.drawOutline(it, zoom)) return;
    if (it.colors && it.image && !it.text && !this.inLayer && this.drawVertexColored(it, wireframe, zoom)) return;
    const v = it.vertices;
    const idx = it.indices;
    if (it.text) {
      // Text: draw in the box frame (y down), mapped onto the box by its world matrix.
      const m = it.text.matrix;
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.transform(m.a, m.c, m.b, m.d, m.x, m.y);
      ctx.scale(1, -1);
      drawTextBox(ctx as unknown as TextContext, it.text, it.color);
      ctx.restore();
    } else if (!it.image) {
      // Solid shape: fill the outline polygon (indices only needed by GPU renderers).
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (let i = 0; i < v.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, v[i], v[i + 1]);
      ctx.closePath();
      ctx.fillStyle = css(it.color);
      ctx.fill();
      if (it.stroke) {
        ctx.strokeStyle = css(it.stroke.color);
        ctx.lineWidth = it.stroke.width;
        ctx.stroke();
      }
    } else {
      // Packed images sample their atlas page; uvs are already in page space.
      const tex = it.texture ?? it.image;
      const raw = this.source(tex.id);
      const dark = it.dark && (it.dark[0] > 0 || it.dark[1] > 0 || it.dark[2] > 0) ? it.dark : undefined;
      const tint = it.color[0] < 1 || it.color[1] < 1 || it.color[2] < 1 || !!dark;
      const tintedImg = raw && tint ? this.tinted(raw, it.color[0], it.color[1], it.color[2], it.textureRect ?? undefined, dark) : null;
      const img = tintedImg ?? raw;
      ctx.globalAlpha = it.color[3];
      const iw = tex.width;
      const ih = tex.height;
      // Triangles that share one image->world map (a region's two triangles,
      // flat parts of a mesh) are drawn once through one combined clip. Drawn
      // one by one, their grown clips overlap along the shared edges and the
      // overlap is painted twice: a bright seam under additive blending.
      const tr = it.textureRect;
      let group: number[][] = [];
      let gm: number[] | null = null;
      const flush = () => {
        if (!gm || !group.length || !img) return;
        ctx.save();
        ctx.beginPath();
        // Slightly expand each clip triangle around its centroid to hide seams
        // with neighbouring groups; every triangle is wound the same way so the
        // nonzero rule fills overlaps instead of cutting them out.
        const grow = 0.6 / zoom;
        for (const [x0, y0, x1, y1, x2, y2] of group) {
          const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3;
          const ex = (x: number, y: number): [number, number] => {
            const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1;
            return [x + (dx / l) * grow, y + (dy / l) * grow];
          };
          const ccw = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0) > 0;
          ctx.moveTo(...ex(x0, y0));
          if (ccw) {
            ctx.lineTo(...ex(x1, y1));
            ctx.lineTo(...ex(x2, y2));
          } else {
            ctx.lineTo(...ex(x2, y2));
            ctx.lineTo(...ex(x1, y1));
          }
          ctx.closePath();
        }
        ctx.clip();
        ctx.transform(gm[0], gm[1], gm[2], gm[3], gm[4], gm[5]);
        // A packed image draws only its own rect of the page (not its neighbours or edge padding).
        if (tr && tintedImg) ctx.drawImage(img, 0, 0, tr.width, tr.height, tr.x, tr.y, tr.width, tr.height);
        else if (tr) ctx.drawImage(img, tr.x, tr.y, tr.width, tr.height, tr.x, tr.y, tr.width, tr.height);
        else ctx.drawImage(img, 0, 0);
        ctx.restore();
        group = [];
        gm = null;
      };
      for (let t = 0; t < idx.length; t += 3) {
        const i0 = idx[t] * 2;
        const i1 = idx[t + 1] * 2;
        const i2 = idx[t + 2] * 2;
        const x0 = v[i0], y0 = v[i0 + 1], x1 = v[i1], y1 = v[i1 + 1], x2 = v[i2], y2 = v[i2 + 1];
        if (!img) {
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.closePath();
          ctx.fillStyle = "rgba(200,120,255,0.35)";
          ctx.fill();
          continue;
        }
        const u0 = it.uvs[i0] * iw, w0 = it.uvs[i0 + 1] * ih;
        const u1 = it.uvs[i1] * iw, w1 = it.uvs[i1 + 1] * ih;
        const u2 = it.uvs[i2] * iw, w2 = it.uvs[i2 + 1] * ih;
        // Affine map from image (u,v) to world (x,y).
        const det = (u1 - u0) * (w2 - w0) - (u2 - u0) * (w1 - w0);
        if (Math.abs(det) < 1e-9) continue;
        const a = ((x1 - x0) * (w2 - w0) - (x2 - x0) * (w1 - w0)) / det;
        const b = ((y1 - y0) * (w2 - w0) - (y2 - y0) * (w1 - w0)) / det;
        const c = ((x2 - x0) * (u1 - u0) - (x1 - x0) * (u2 - u0)) / det;
        const d = ((y2 - y0) * (u1 - u0) - (y1 - y0) * (u2 - u0)) / det;
        const e = x0 - a * u0 - c * w0;
        const f = y0 - b * u0 - d * w0;
        const m = [a, b, c, d, e, f];
        if (gm && !sameMap(gm, m)) flush();
        gm ??= m;
        group.push([x0, y0, x1, y1, x2, y2]);
      }
      flush();
      if (tint && !tintedImg) {
        // No offscreen canvas to tint into: approximate by multiplying a colour fill over the geometry.
        ctx.save();
        ctx.globalCompositeOperation = "multiply";
        ctx.globalAlpha = 1;
        ctx.fillStyle = css([it.color[0], it.color[1], it.color[2], 1]);
        ctx.beginPath();
        for (let t = 0; t < idx.length; t += 3)
          for (let k = 0; k < 3; k++) {
            const p = idx[t + k] * 2;
            (k ? ctx.lineTo : ctx.moveTo).call(ctx, v[p], v[p + 1]);
          }
        ctx.fill();
        ctx.restore();
      }
    }
    if (wireframe) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(0,200,255,0.8)";
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (let t = 0; t < idx.length; t += 3) {
        const p = [idx[t] * 2, idx[t + 1] * 2, idx[t + 2] * 2];
        ctx.moveTo(v[p[0]], v[p[0] + 1]);
        ctx.lineTo(v[p[1]], v[p[1] + 1]);
        ctx.lineTo(v[p[2]], v[p[2] + 1]);
        ctx.closePath();
      }
      ctx.stroke();
    }
  }

  /** True while drawing an item into the vertex-colour layer (that pass draws the plain image). */
  private inLayer = false;
  private layer: { canvas: { width: number; height: number; getContext(id: "2d"): Ctx2D | null }; ctx: Ctx2D } | null = null;

  /**
   * An outline or glow: many moved copies of one picture in one flat colour. The first copy is drawn once into a layer,
   * filled with the colour, and the layer is stamped at every offset (drawing each copy's triangles would be slow).
   * Returns false when no layer can be made, so the copies are drawn as ordinary triangles.
   */
  private drawOutline(it: DrawItem, zoom: number): boolean {
    const { ctx } = this;
    const { offsets } = it.outline!;
    const count = offsets.length / 2;
    const m = ctx.getTransform();
    const n = it.vertices.length / count;
    const vertices = it.vertices.subarray(0, n);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i += 2) {
      const dx = m.a * vertices[i] + m.c * vertices[i + 1] + m.e;
      const dy = m.b * vertices[i] + m.d * vertices[i + 1] + m.f;
      x0 = Math.min(x0, dx);
      y0 = Math.min(y0, dy);
      x1 = Math.max(x1, dx);
      y1 = Math.max(y1, dy);
    }
    // Copy k relative to the first one, in device pixels.
    const moves: number[] = [];
    let reach = 0;
    for (let k = 0; k < count; k++) {
      const ox = offsets[k * 2] - offsets[0];
      const oy = offsets[k * 2 + 1] - offsets[1];
      moves.push(m.a * ox + m.c * oy, m.b * ox + m.d * oy);
      reach = Math.max(reach, Math.abs(moves[k * 2]), Math.abs(moves[k * 2 + 1]));
    }
    // Only what can end up on the canvas after a move.
    const bx = Math.max(-reach, x0 - 2) | 0;
    const by = Math.max(-reach, y0 - 2) | 0;
    const bw = Math.ceil(Math.min(ctx.canvas.width + reach, x1 + 2)) - bx;
    const bh = Math.ceil(Math.min(ctx.canvas.height + reach, y1 + 2)) - by;
    if (bw <= 0 || bh <= 0) return true;
    if (bw * bh > 4096 * 4096) return false;
    const det = m.a * m.d - m.b * m.c;
    if (!det) return true;
    const layer = this.layerFor(bw, bh);
    if (!layer) return false;
    const L = layer.ctx;
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.globalCompositeOperation = "source-over";
    L.globalAlpha = 1;
    L.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    L.setTransform(m.a, m.b, m.c, m.d, m.e - bx, m.f - by);
    this.ctx = L;
    this.inLayer = true;
    try {
      const indices = it.indices.subarray(0, it.indices.length / count);
      this.drawItem({ ...it, vertices, indices, outline: undefined, color: [1, 1, 1, 1], dark: undefined, blend: "normal" }, false, zoom);
    } finally {
      this.ctx = ctx;
      this.inLayer = false;
    }
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.globalAlpha = 1;
    L.globalCompositeOperation = "source-in";
    L.fillStyle = css([it.color[0], it.color[1], it.color[2], 1]);
    L.fillRect(0, 0, bw, bh);
    L.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.transform(m.d / det, -m.b / det, -m.c / det, m.a / det, (m.c * m.f - m.d * m.e) / det, (m.b * m.e - m.a * m.f) / det);
    ctx.globalAlpha = it.color[3];
    ctx.globalCompositeOperation = BLEND[it.blend] ?? "source-over";
    for (let k = 0; k < count; k++) ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, bw, bh, bx + moves[k * 2], by + moves[k * 2 + 1], bw, bh);
    ctx.restore();
    return true;
  }

  /**
   * The shared scratch layer, grown to at least `w` × `h`; null when the host can't make canvases. Clear all of it
   * before use, not only the part needed: @napi-rs/canvas queues drawing and only a full clear drops what earlier
   * items queued, which can otherwise show up in this one.
   */
  private layerFor(w: number, h: number) {
    if (!this.layer || this.layer.canvas.width < w || this.layer.canvas.height < h) {
      const c = this.makeCanvas(Math.max(w, this.layer?.canvas.width ?? 0), Math.max(h, this.layer?.canvas.height ?? 0)) as NonNullable<typeof this.layer>["canvas"] | null;
      const g = c?.getContext("2d");
      if (!c || !g) return null;
      this.layer = { canvas: c, ctx: g };
    }
    return this.layer;
  }

  /**
   * An image item with vertex colours. A 2D canvas can't blend colours across a triangle, so the item is drawn
   * untinted into a layer the size of its screen bounds, every pixel is multiplied by the colour interpolated across
   * its triangle, and the layer is drawn back with the item's blend mode (and the current clip). Returns false when
   * the layer's pixels can't be read (a cross-origin image), so the item is drawn with its plain tint instead.
   */
  private drawVertexColored(it: DrawItem, wireframe: boolean, zoom: number): boolean {
    const { ctx } = this;
    const cols = it.colors!;
    const m = ctx.getTransform();
    const v = it.vertices;
    const n = v.length / 2;
    const dev = new Float64Array(v.length);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = v[i * 2];
      const y = v[i * 2 + 1];
      const dx = (dev[i * 2] = m.a * x + m.c * y + m.e);
      const dy = (dev[i * 2 + 1] = m.b * x + m.d * y + m.f);
      x0 = Math.min(x0, dx);
      y0 = Math.min(y0, dy);
      x1 = Math.max(x1, dx);
      y1 = Math.max(y1, dy);
    }
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    const bx = Math.max(0, Math.floor(x0) - 2);
    const by = Math.max(0, Math.floor(y0) - 2);
    const bw = Math.min(W, Math.ceil(x1) + 2) - bx;
    const bh = Math.min(H, Math.ceil(y1) + 2) - by;
    if (bw <= 0 || bh <= 0) return true;
    if (bw * bh > 4096 * 4096) return false;
    const layer = this.layerFor(bw, bh);
    if (!layer) return false;
    const L = layer.ctx;
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.globalCompositeOperation = "source-over";
    L.globalAlpha = 1;
    L.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    L.setTransform(m.a, m.b, m.c, m.d, m.e - bx, m.f - by);
    // The plain image: colour, alpha and the two-colour tint are applied per pixel below.
    this.ctx = L;
    this.inLayer = true;
    try {
      this.drawItem({ ...it, colors: undefined, color: [1, 1, 1, 1], dark: undefined, blend: "normal" }, false, zoom);
    } finally {
      this.ctx = ctx;
      this.inLayer = false;
    }
    // Some canvases (@napi-rs/canvas) apply the current transform to getImageData/putImageData: read and write
    // the pixels with none.
    L.setTransform(1, 0, 0, 1, 0, 0);
    let data: ImageData;
    try {
      data = L.getImageData(0, 0, bw, bh);
    } catch {
      return false;
    }
    const px = data.data;
    const done = new Uint8Array(bw * bh);
    const idx = it.indices;
    // Two-colour tint, as the GPU renderers do with the vertex colour as the light colour: dark + (light - dark) × texture.
    const dk = it.dark && (it.dark[0] > 0 || it.dark[1] > 0 || it.dark[2] > 0) ? it.dark : null;
    const d0 = dk ? dk[0] * 255 : 0;
    const d1 = dk ? dk[1] * 255 : 0;
    const d2 = dk ? dk[2] * 255 : 0;
    // Each triangle colours the pixels whose centres lie inside it, or within a pixel of it (the drawn image reaches
    // a little past the edges to hide seams); a pixel takes the first triangle that claims it.
    for (let pass = 0; pass < 2; pass++)
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t];
        const b = idx[t + 1];
        const c = idx[t + 2];
        const ax = dev[a * 2] - bx, ay = dev[a * 2 + 1] - by;
        const bxv = dev[b * 2] - bx, byv = dev[b * 2 + 1] - by;
        const cx = dev[c * 2] - bx, cy = dev[c * 2 + 1] - by;
        const det = (byv - cy) * (ax - cx) + (cx - bxv) * (ay - cy);
        if (Math.abs(det) < 1e-9) continue;
        // Barycentric weights grow by 1/height per pixel away from the opposite edge: a 1 px margin in pass 2.
        const margin = pass ? 1 : 0;
        const ea = margin * Math.hypot(byv - cy, cx - bxv) / Math.abs(det);
        const eb = margin * Math.hypot(cy - ay, ax - cx) / Math.abs(det);
        const ec = margin * Math.hypot(ay - byv, bxv - ax) / Math.abs(det);
        const minX = Math.max(0, Math.floor(Math.min(ax, bxv, cx) - margin));
        const maxX = Math.min(bw - 1, Math.ceil(Math.max(ax, bxv, cx) + margin));
        const minY = Math.max(0, Math.floor(Math.min(ay, byv, cy) - margin));
        const maxY = Math.min(bh - 1, Math.ceil(Math.max(ay, byv, cy) + margin));
        for (let py = minY; py <= maxY; py++)
          for (let pxi = minX; pxi <= maxX; pxi++) {
            const k = py * bw + pxi;
            if (done[k]) continue;
            const sx = pxi + 0.5;
            const sy = py + 0.5;
            let wa = ((byv - cy) * (sx - cx) + (cx - bxv) * (sy - cy)) / det;
            let wb = ((cy - ay) * (sx - cx) + (ax - cx) * (sy - cy)) / det;
            let wc = 1 - wa - wb;
            if (wa < -ea || wb < -eb || wc < -ec) continue;
            done[k] = 1;
            const o = k * 4;
            if (!px[o + 3]) continue;
            wa = Math.max(0, wa);
            wb = Math.max(0, wb);
            wc = Math.max(0, wc);
            const s = wa + wb + wc || 1;
            const lit = (ch: number) => (wa * cols[a * 4 + ch] + wb * cols[b * 4 + ch] + wc * cols[c * 4 + ch]) / s;
            const l0 = lit(0) * 255;
            const l1 = lit(1) * 255;
            const l2 = lit(2) * 255;
            px[o] = Math.round(d0 + ((l0 - d0) * px[o]) / 255);
            px[o + 1] = Math.round(d1 + ((l1 - d1) * px[o + 1]) / 255);
            px[o + 2] = Math.round(d2 + ((l2 - d2) * px[o + 2]) / 255);
            px[o + 3] = Math.round(px[o + 3] * lit(3));
          }
      }
    // Pixels no triangle reached (none should be drawn) are cleared rather than left untinted.
    for (let k = 0; k < done.length; k++) if (!done[k]) px[k * 4 + 3] = 0;
    L.putImageData(data, 0, 0);
    ctx.save();
    // Back to device space by undoing the current transform: relative, so it also holds when setTransform is
    // composed with a host's own transform (Phaser's canvas mode wraps the context that way).
    const det = m.a * m.d - m.b * m.c;
    if (!det) {
      ctx.restore();
      return true;
    }
    ctx.transform(m.d / det, -m.b / det, -m.c / det, m.a / det, (m.c * m.f - m.d * m.e) / det, (m.b * m.e - m.a * m.f) / det);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = BLEND[it.blend] ?? "source-over";
    ctx.drawImage(layer.canvas as unknown as CanvasImageSource, 0, 0, bw, bh, bx, by, bw, bh);
    ctx.restore();
    if (wireframe) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "rgba(0,200,255,0.8)";
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (let t = 0; t < idx.length; t += 3) {
        ctx.moveTo(v[idx[t] * 2], v[idx[t] * 2 + 1]);
        ctx.lineTo(v[idx[t + 1] * 2], v[idx[t + 1] * 2 + 1]);
        ctx.lineTo(v[idx[t + 2] * 2], v[idx[t + 2] * 2 + 1]);
        ctx.closePath();
      }
      ctx.stroke();
    }
    return true;
  }

  /**
   * Particle batch: each quad (TL, TR, BR, BL) maps the unit square, so a soft dot, a solid square or the image
   * is drawn into it with the quad's colour. Images are tinted by alpha only.
   */
  private drawParticles(it: DrawItem) {
    const { ctx } = this;
    const v = it.vertices;
    const cols = it.colors;
    const look = it.particles!.look;
    const tex = look === "image" ? (it.texture ?? it.image) : null;
    const img = tex ? this.source(tex.id) : null;
    if (look === "image" && !img) return;
    const tr = it.textureRect;
    for (let q = 0; q < it.particles!.count; q++) {
      const o = q * 8;
      const c = q * 16;
      const r = cols ? cols[c] : it.color[0];
      const g = cols ? cols[c + 1] : it.color[1];
      const b = cols ? cols[c + 2] : it.color[2];
      const a = cols ? cols[c + 3] : it.color[3];
      if (a <= 0) continue;
      ctx.save();
      // Unit square → quad: origin TL, u axis TL→TR, v axis TL→BL.
      ctx.transform(v[o + 2] - v[o], v[o + 3] - v[o + 1], v[o + 6] - v[o], v[o + 7] - v[o + 1], v[o], v[o + 1]);
      if (look === "image") {
        ctx.globalAlpha = a;
        if (tr) ctx.drawImage(img!, tr.x, tr.y, tr.width, tr.height, 0, 0, 1, 1);
        else ctx.drawImage(img!, 0, 0, 1, 1);
      } else if (look === "square") {
        ctx.globalAlpha = 1;
        ctx.fillStyle = css([r, g, b, a]);
        ctx.fillRect(0, 0, 1, 1);
      } else {
        ctx.globalAlpha = 1;
        ctx.fillStyle = this.dotGradient(r, g, b, a);
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.restore();
    }
  }

  private dotGradient(r: number, g: number, b: number, a: number): CanvasGradient {
    const grad = this.ctx.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.5);
    for (const s of DOT_STOPS) grad.addColorStop(s, css([r, g, b, a * particleDotAlpha(s)]));
    return grad;
  }

  drawBoundingBoxes(sk: Skeleton, zoom: number) {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.setLineDash([4 / zoom, 3 / zoom]);
    ctx.lineWidth = 1.5 / zoom;
    for (const slot of sk.slots) {
      if (!slot.bone.active) continue;
      const atts = [sk.doc.skeleton.skins[0], sk.skin].flatMap((k) => Object.values(k?.attachments[slot.data.id] ?? {}));
      const box = atts.find((a) => a.type === "boundingBox");
      const poly = box ? sk.hitPolygon(slot) : null;
      if (!poly || box?.type !== "boundingBox") continue;
      // Its editor colour (default orange), outlined with a light fill.
      const color = /^#[0-9a-f]{6}$/i.test(box.color ?? "") ? box.color! : "#ffb400";
      ctx.beginPath();
      for (let i = 0; i < poly.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, poly[i], poly[i + 1]);
      ctx.closePath();
      ctx.fillStyle = `${color}1a`;
      ctx.fill();
      ctx.strokeStyle = `${color}e6`;
      ctx.stroke();
    }
    // Clipping masks: dashed violet outline.
    ctx.strokeStyle = "rgba(190,120,255,0.95)";
    ctx.setLineDash([6 / zoom, 3 / zoom]);
    for (const slot of sk.slots) {
      const att = sk.getAttachment(slot);
      if (att?.type !== "clipping") continue;
      const poly = sk.attachmentWorldVertices(slot, att);
      ctx.beginPath();
      for (let i = 0; i < poly.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, poly[i], poly[i + 1]);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  drawPaths(sk: Skeleton, zoom: number) {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    for (const slot of sk.drawOrder) {
      const att = sk.getAttachment(slot);
      if (!att || att.type !== "path") continue;
      const v = sk.attachmentWorldVertices(slot, att);
      const line = splinePolyline(buildSpline(v, att.closed));
      ctx.strokeStyle = att.color;
      ctx.lineWidth = 2 / zoom;
      ctx.beginPath();
      for (let i = 0; i < line.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, line[i], line[i + 1]);
      ctx.stroke();
      // Handles and anchors.
      ctx.lineWidth = 1 / zoom;
      ctx.beginPath();
      for (let k = 0; k + 5 < v.length; k += 6) {
        ctx.moveTo(v[k], v[k + 1]);
        ctx.lineTo(v[k + 2], v[k + 3]);
        ctx.lineTo(v[k + 4], v[k + 5]);
      }
      ctx.stroke();
      ctx.fillStyle = att.color;
      const r = 3 / zoom;
      for (let k = 0; k + 5 < v.length; k += 6) {
        ctx.fillRect(v[k + 2] - r, v[k + 3] - r, r * 2, r * 2);
        for (const h of [k, k + 4]) {
          ctx.beginPath();
          ctx.arc(v[h], v[h + 1], r * 0.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  drawBones(sk: Skeleton, zoom: number, selected: string | null) {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    for (const b of sk.bones) {
      if (!b.active) continue; // skin bone outside the current skin
      const m = b.world;
      const len = b.data.length;
      const sel = b.data.id === selected;
      const color = sel ? "#ffcc00" : (b.data.color ?? "#8ad4ff");
      if (len > 0) {
        const w = Math.min(len * 0.12, 10 / zoom) + 2 / zoom;
        const [ex, ey] = apply(m, len, 0);
        const [ux, uy] = apply(m, len * 0.15, w);
        const [lx, ly] = apply(m, len * 0.15, -w);
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(ux, uy);
        ctx.lineTo(ex, ey);
        ctx.lineTo(lx, ly);
        ctx.closePath();
        ctx.fillStyle = sel ? "rgba(255,204,0,0.55)" : "rgba(138,212,255,0.35)";
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2 / zoom;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(m.x, m.y, 3.5 / zoom, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
}

/** How scaled images are resampled onto a page: bilinear, bicubic (the canvas's "high" smoothing) or nearest. */
export type AtlasResample = "bilinear" | "bicubic" | "nearest";

/**
 * Compose one atlas page: draws each packed image into its rect (the trimmed part, when trimmed) and fills the
 * white block. Aliases (regions sharing a rect) are drawn once and empty (blank) regions not at all. `ctx` should
 * be a fresh `page.width x page.height` canvas. Returns the images that were missing. By default edge pixels are
 * extruded into half the padding (up to 2 px); pass `extrude: 0` to leave that to `padEdges` on the pixel bytes.
 */
export function drawAtlasPage(ctx: Ctx2D, atlas: AtlasData, pageId: string, images: ImageResolver, opts: { extrude?: number; resample?: AtlasResample } = {}): string[] {
  const missing: string[] = [];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.imageSmoothingEnabled = opts.resample !== "nearest";
  if (opts.resample !== "nearest") ctx.imageSmoothingQuality = opts.resample === "bicubic" ? "high" : "low";
  const extrudeBy = opts.extrude ?? Math.min(2, Math.floor(atlas.padding / 2));
  const drawn = new Set<string>();
  for (const r of atlas.regions) {
    if (r.page !== pageId || r.empty) continue;
    const key = `${r.x},${r.y}`;
    if (drawn.has(key)) continue;
    const img = images(r.image) as (CanvasImageSource & ImageSource) | null | undefined;
    if (!img) {
      missing.push(r.image);
      continue;
    }
    drawn.add(key);
    // Source images may be stored at a different resolution than the asset size; scale the source rect.
    const kx = (img.width || r.originalWidth) / r.originalWidth;
    const ky = (img.height || r.originalHeight) / r.originalHeight;
    if (r.rotated) {
      // Stored turned 90° clockwise: image pixel (ix, iy) lands at page (x + height - iy, y + ix).
      ctx.save();
      ctx.setTransform(0, 1, -1, 0, r.x + r.height, r.y);
      ctx.drawImage(img, r.offsetX * kx, r.offsetY * ky, r.width * kx, r.height * ky, 0, 0, r.width, r.height);
      ctx.restore();
    } else ctx.drawImage(img, r.offsetX * kx, r.offsetY * ky, r.width * kx, r.height * ky, r.x, r.y, r.width, r.height);
    extrude(ctx, regionPageRect(r), extrudeBy);
  }
  const w = atlas.white;
  if (w && w.page === pageId) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(w.x, w.y, w.width, w.height);
  }
  return missing;
}

/**
 * Copy a packed rect's edge pixels `e` pixels outwards into its padding. Linear filtering at the rect's border
 * then blends with the edge colour instead of transparent padding, matching a loose texture's CLAMP_TO_EDGE.
 */
/**
 * Cut a packed image back out of its atlas page into `ctx` (sized originalWidth × originalHeight), undoing the trim
 * offset and any 90° rotation. Used to re-pack an already packed document.
 */
export function drawRegionFromPage(ctx: Ctx2D, page: CanvasImageSource, r: AtlasRegion, premultiplied = false) {
  ctx.save();
  if (r.rotated) {
    // Inverse of the packing transform: page (px, py) → image (py - y + offsetX, x + height - px + offsetY).
    ctx.setTransform(0, -1, 1, 0, r.offsetX - r.y, r.x + r.height + r.offsetY);
    ctx.drawImage(page, r.x, r.y, r.height, r.width, r.x, r.y, r.height, r.width);
  } else ctx.drawImage(page, r.x, r.y, r.width, r.height, r.offsetX, r.offsetY, r.width, r.height);
  ctx.restore();
  if (premultiplied) {
    // The page stores rgb × a: turn the cut-out back into straight alpha.
    const data = ctx.getImageData(r.offsetX, r.offsetY, r.width, r.height);
    unpremultiplyPixels(data.data);
    ctx.putImageData(data, r.offsetX, r.offsetY);
  }
}

/**
 * A straight-alpha copy of an image whose pixels are stored premultiplied (rgb × a), for 2D canvases, which only
 * composite straight alpha. Null when no canvas can be made or the pixels can't be read (cross-origin).
 */
export function straightAlphaCopy(img: CanvasImageSource, makeCanvas: (w: number, h: number) => { getContext(id: "2d"): Ctx2D | null } | null): CanvasImageSource | null {
  const src = img as { naturalWidth?: number; naturalHeight?: number; width: number; height: number };
  const w = src.naturalWidth || src.width;
  const h = src.naturalHeight || src.height;
  if (!w || !h) return null;
  const c = makeCanvas(w, h);
  const g = c?.getContext("2d");
  if (!c || !g) return null;
  try {
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, w, h);
    unpremultiplyPixels(data.data);
    g.putImageData(data, 0, 0);
    return c as unknown as CanvasImageSource;
  } catch {
    return null;
  }
}

function extrude(ctx: Ctx2D, r: { x: number; y: number; width: number; height: number }, e: number) {
  if (e <= 0) return;
  const W = r.width + 2 * e;
  const H = r.height + 2 * e;
  const data = ctx.getImageData(r.x - e, r.y - e, W, H);
  const p = data.data;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(Math.max(y, e), e + r.height - 1);
    for (let x = 0; x < W; x++) {
      const sx = Math.min(Math.max(x, e), e + r.width - 1);
      if (sx === x && sy === y) continue;
      const d = (y * W + x) * 4;
      const s = (sy * W + sx) * 4;
      p[d] = p[s];
      p[d + 1] = p[s + 1];
      p[d + 2] = p[s + 2];
      p[d + 3] = p[s + 3];
    }
  }
  ctx.putImageData(data, r.x - e, r.y - e);
}

export * from "./atlas.ts";

/** True when two affine maps place every image pixel within ~1/100 px of each other. */
function sameMap(p: number[], q: number[]): boolean {
  for (let i = 0; i < 4; i++) if (Math.abs(p[i] - q[i]) > 1e-5 * Math.max(1, Math.abs(p[i]))) return false;
  return Math.abs(p[4] - q[4]) < 1e-2 && Math.abs(p[5] - q[5]) < 1e-2;
}
