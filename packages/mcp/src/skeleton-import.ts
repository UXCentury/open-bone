import { existsSync, statSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { type AtlasCrop, type Id, type ImportResult, type PartMask, type SourceImage, importDragonBones, importSpine, isDragonBones, isSpineJson, parseDragonBonesAtlas, parseSpineAtlas, unpremultiplyPixels } from "@openbone/core";
import { decodeImage } from "./image-load.ts";

/**
 * Read a skeleton made in another 2D animation tool from disk: its JSON plus a texture atlas (`.atlas` and pages)
 * or loose images, and turn it into an OpenBone document. Images end up embedded as PNG data URIs.
 */

const IMAGE = /\.(png|jpe?g|webp)$/i;
const mimeOf = (p: string) => (/\.jpe?g$/i.test(p) ? "image/jpeg" : /\.webp$/i.test(p) ? "image/webp" : "image/png");

async function listImages(dir: string, depth = 4): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, left: number) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && left > 0) await walk(p, left - 1);
      else if (e.isFile() && IMAGE.test(e.name)) out.push(p);
    }
  };
  await walk(dir, depth);
  return out;
}

/** Cut atlas regions out of their pages (files next to the atlas) into images of their original size. */
export async function cutAtlasFromDisk(crops: AtlasCrop[], atlasDir: string): Promise<{ images: Map<string, SourceImage>; missingPages: string[] }> {
  const images = new Map<string, SourceImage>();
  const pages = new Map<string, Awaited<ReturnType<typeof decodeImage>> | null>();
  const missing = new Set<string>();
  for (const c of crops) {
    if (!pages.has(c.page)) {
      const file = path.join(atlasDir, c.page);
      pages.set(c.page, existsSync(file) ? await decodeImage(await readFile(file)).catch(() => null) : null);
    }
    const page = pages.get(c.page);
    if (!page) {
      missing.add(c.page);
      continue;
    }
    const canvas = createCanvas(Math.max(1, Math.round(c.originalWidth)), Math.max(1, Math.round(c.originalHeight)));
    const g = canvas.getContext("2d");
    const turned = c.rotate === 90 || c.rotate === 270;
    const pw = turned ? c.height : c.width;
    const ph = turned ? c.width : c.height;
    g.translate(c.offsetX + c.width / 2, c.offsetY + c.height / 2);
    g.rotate((-c.rotate * Math.PI) / 180);
    g.drawImage(page, c.x, c.y, pw, ph, -pw / 2, -ph / 2, pw, ph);
    if (c.pma) {
      const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
      unpremultiplyPixels(pixels.data);
      g.resetTransform();
      g.putImageData(pixels, 0, 0);
    }
    images.set(c.name, { src: `data:image/png;base64,${canvas.toBuffer("image/png").toString("base64")}`, width: canvas.width, height: canvas.height });
  }
  return { images, missingPages: [...missing] };
}

export interface ForeignSkeletonOptions {
  /** Atlas file (default: `<name>.atlas` or `<name>.atlas.txt` next to the JSON, if there is one). */
  atlas?: string;
  /** Folder of loose images (default: the data's images path, else `images/` next to the JSON, else the JSON's folder). */
  images?: string;
  name?: string;
  /** DragonBones: which armature to import (default: the one named like the file, else the biggest). */
  armature?: string;
}

export async function importSkeletonFile(file: string, o: ForeignSkeletonOptions = {}): Promise<ImportResult & { atlas: string | null; imageDir: string | null }> {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  const json = JSON.parse(await readFile(abs, "utf8"));
  const base = path.basename(abs).replace(/\.json$/i, "");
  const dragon = isDragonBones(json);
  if (!dragon && !isSpineJson(json)) throw new Error(`${path.basename(abs)} is not skeleton JSON this importer reads (3.8–4.2 skeleton JSON or DragonBones 5.x).`);
  if (dragon) {
    // DragonBones: <name>_ske.json next to <name>_tex.json and its page <name>_tex.png.
    const stemName = base.replace(/_ske$/i, "");
    const tex = o.atlas ? path.resolve(o.atlas) : path.join(dir, `${stemName}_tex.json`);
    const images = new Map<string, SourceImage>();
    const notes: string[] = [];
    if (existsSync(tex)) {
      const parsed = parseDragonBonesAtlas(await readFile(tex, "utf8"));
      const pageName = existsSync(path.join(path.dirname(tex), parsed.page)) ? parsed.page : path.basename(tex).replace(/\.json$/i, ".png");
      const cut = await cutAtlasFromDisk(parsed.crops.map((c) => ({ ...c, page: pageName })), path.dirname(tex));
      for (const [k, v] of cut.images) images.set(k, v);
      if (cut.missingPages.length) notes.push(`Atlas page not found next to ${path.basename(tex)}: ${cut.missingPages.join(", ")}`);
    } else notes.push(`No texture atlas found (${path.basename(tex)}); pass atlas.`);
    const r = importDragonBones(json, images, { name: o.name ?? stemName, armature: o.armature });
    return { ...r, warnings: [...notes, ...r.warnings], atlas: existsSync(tex) ? tex : null, imageDir: null };
  }

  const images = new Map<string, SourceImage>();
  // Loose images first, so atlas regions (more exact) win on name clashes.
  const declared = typeof json.skeleton?.images === "string" && json.skeleton.images ? path.resolve(dir, json.skeleton.images) : null;
  const imageDir = o.images ? path.resolve(o.images) : [declared, path.join(dir, "images")].find((d): d is string => !!d && statDir(d)) ?? null;
  if (imageDir) {
    for (const p of await listImages(imageDir)) {
      const im = await decodeImage(await readFile(p)).catch(() => null);
      if (!im) continue;
      const key = path.relative(imageDir, p).split(path.sep).join("/").replace(IMAGE, "");
      images.set(key, { src: `data:${mimeOf(p)};base64,${(await readFile(p)).toString("base64")}`, width: im.width, height: im.height });
    }
  }
  const atlas = o.atlas ? path.resolve(o.atlas) : [`${base}.atlas`, `${base}.atlas.txt`, `${base.replace(/[-_](ske|skeleton|pro|ess)$/i, "")}.atlas`].map((n) => path.join(dir, n)).find((p) => existsSync(p)) ?? null;
  const notes: string[] = [];
  if (atlas) {
    const parsed = parseSpineAtlas(await readFile(atlas, "utf8"));
    const cut = await cutAtlasFromDisk(parsed.crops, path.dirname(atlas));
    for (const [k, v] of cut.images) images.set(k, v);
    if (cut.missingPages.length) notes.push(`Atlas pages not found next to ${path.basename(atlas)}: ${cut.missingPages.join(", ")}`);
  }
  const r = importSpine(json, images, { name: o.name ?? base });
  return { ...r, warnings: [...notes, ...r.warnings], atlas, imageDir };
}

function statDir(d: string): boolean {
  try {
    return statSync(d).isDirectory();
  } catch {
    return false;
  }
}

/** Alpha masks of every loose image in the open project, for AutoRig (packed-only images fall back to rectangles). */
export async function partMasks(session: { doc: import("@openbone/core").OpenBoneDocument; readImageSrc(src: string): Promise<Buffer | string> }): Promise<Map<Id, PartMask>> {
  const out = new Map<Id, PartMask>();
  for (const im of session.doc.images) {
    if (!im.src) continue;
    const img = await decodeImage(await session.readImageSrc(im.src)).catch(() => null);
    if (!img) continue;
    const c = createCanvas(img.width, img.height);
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, img.width, img.height).data;
    const alpha = new Uint8Array(img.width * img.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
    out.set(im.id, { width: img.width, height: img.height, alpha });
  }
  return out;
}
