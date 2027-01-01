import type { OpenBoneDocument } from "../types.ts";

/**
 * Shared pieces of the importers that turn other 2D skeleton formats into OpenBone documents. The importers are pure:
 * they never read files or decode images. Callers pass the images they found (loose files, or regions cut out of an
 * atlas with the crops below) and get a document back.
 */

/** An image the importer may use, by the name the source data refers to it with (path without extension). */
export interface SourceImage {
  /** data: URI, relative path or URL. */
  src: string;
  width: number;
  height: number;
}

/**
 * One region of a packed texture to cut out as its own image. `x, y, width, height` is the packed rectangle in page
 * pixels (y-down) as stored, so a `rotated` region covers `height × width` on the page. The cut image is
 * `originalWidth × originalHeight` with the region's pixels at `offsetX, offsetY` (y-down) inside it.
 */
export interface AtlasCrop {
  /** Image name the skeleton data uses (path without extension). */
  name: string;
  /** Page file name as written in the atlas ("hero.png"). */
  page: string;
  /** The source page stores premultiplied RGB. Restore straight alpha when cutting out a loose image. */
  pma?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees the region was turned clockwise to pack it: 0, 90, 180 or 270. Undo it when cutting. */
  rotate: 0 | 90 | 180 | 270;
  offsetX: number;
  offsetY: number;
  originalWidth: number;
  originalHeight: number;
}

export interface ImportResult {
  doc: OpenBoneDocument;
  /** Things that could not be brought over exactly (unsupported features, approximations). */
  warnings: string[];
  /** Image names the data uses that were not in `images`: their attachments are kept, drawn as empty images. */
  missingImages: string[];
}

/** Path without folder or extension separators collapsed: how importers match image names ("arm/left.png" → "arm/left"). */
export function imageKey(path: string): string {
  return path.replace(/\\/g, "/").replace(/\.(png|jpe?g|webp)$/i, "");
}

/** Look an image up by its full path, then by the path without extension, then by its last path part. */
export function findSourceImage(images: Map<string, SourceImage> | Record<string, SourceImage>, path: string): SourceImage | undefined {
  const get = (k: string) => (images instanceof Map ? images.get(k) : Object.hasOwn(images, k) ? images[k] : undefined);
  const key = imageKey(path);
  return get(path) ?? get(key) ?? get(key.split("/").pop()!);
}

/** "rrggbbaa" / "rrggbb" (any case, optional #) → "#rrggbb" or "#rrggbbaa" (alpha dropped when ff). */
export function hexColor(c: string | undefined, fallback = "#ffffff"): string {
  if (!c) return fallback;
  const s = c.replace(/^#/, "").toLowerCase();
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) return fallback;
  return s.length === 8 && s.endsWith("ff") ? `#${s.slice(0, 6)}` : `#${s}`;
}
