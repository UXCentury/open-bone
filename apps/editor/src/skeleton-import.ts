import { type AtlasCrop, type ImportResult, type SourceImage, importDragonBones, importSpine, isDragonBones, isSpineJson, parseDragonBonesAtlas, parseSpineAtlas, unpremultiplyPixels } from "@openbone/core";
import { confirmDiscard } from "./destructive.ts";
import { askForm } from "./dialogs.tsx";
import { imageSize, readFileAsDataUrl } from "./images.ts";
import { openImportDialogWith } from "./panels/ImportDialog.tsx";
import { loadDocument, toast } from "./state.ts";

/**
 * Import skeletons made in other 2D animation tools: their skeleton JSON plus either a texture atlas (`.atlas` text
 * and its page images) or the loose images. Drop all the files together, or pick them with ☰ Menu → Import skeleton.
 * The skeleton opens as a new project, or its animations, skins or whole skeleton are brought into this one.
 */

const isImage = (f: File) => /\.(png|jpe?g|webp)$/i.test(f.name) || f.type.startsWith("image/");
const stem = (name: string) => name.replace(/\\/g, "/").replace(/\.[^./]+$/, "");
/** Path of a picked or dropped file inside its folder (when the browser gives one), else its name. */
const pathOf = (f: File) => ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).replace(/\\/g, "/");


interface Classified {
  skeletons: { file: File; json: unknown; kind: "spine" | "dragonbones" }[];
  atlases: { file: File; text: string }[];
  /** DragonBones texture atlas JSON (`*_tex.json`). */
  texJson: { file: File; json: unknown }[];
  images: File[];
  rest: File[];
}

async function classify(files: File[]): Promise<Classified> {
  const out: Classified = { skeletons: [], atlases: [], texJson: [], images: [], rest: [] };
  for (const f of files) {
    if (/\.atlas(\.txt)?$/i.test(f.name)) {
      out.atlases.push({ file: f, text: await f.text() });
      continue;
    }
    if (/\.json$/i.test(f.name)) {
      let json: unknown = null;
      try {
        json = JSON.parse(await f.text());
      } catch {
        /* not JSON we know */
      }
      if (json && isSpineJson(json)) out.skeletons.push({ file: f, json, kind: "spine" });
      else if (json && isDragonBones(json)) out.skeletons.push({ file: f, json, kind: "dragonbones" });
      else if (json && typeof json === "object" && Array.isArray((json as { SubTexture?: unknown }).SubTexture)) out.texJson.push({ file: f, json });
      else out.rest.push(f);
      continue;
    }
    if (isImage(f)) out.images.push(f);
    else out.rest.push(f);
  }
  return out;
}

/** True when the files hold a skeleton this importer reads (checked before the usual image / sheet import). */
export async function hasForeignSkeleton(files: File[]): Promise<boolean> {
  if (!files.some((f) => /\.json$/i.test(f.name))) return false;
  return (await classify(files.filter((f) => /\.json$/i.test(f.name)))).skeletons.length > 0;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error("image could not be decoded"));
    im.src = src;
  });
}

/** Cut atlas regions out of their pages into images of their original (untrimmed, unrotated) size. */
export async function cutAtlas(crops: AtlasCrop[], pages: Map<string, string>): Promise<{ images: Map<string, SourceImage>; missingPages: string[] }> {
  const images = new Map<string, SourceImage>();
  const decoded = new Map<string, HTMLImageElement | null>();
  const missingPages = new Set<string>();
  for (const c of crops) {
    if (!decoded.has(c.page)) {
      const src = pages.get(c.page) ?? pages.get(c.page.split("/").pop()!);
      decoded.set(c.page, src ? await loadImage(src).catch(() => null) : null);
    }
    const page = decoded.get(c.page);
    if (!page) {
      missingPages.add(c.page);
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(c.originalWidth));
    canvas.height = Math.max(1, Math.round(c.originalHeight));
    const g = canvas.getContext("2d")!;
    const turned = c.rotate === 90 || c.rotate === 270;
    const pw = turned ? c.height : c.width;
    const ph = turned ? c.width : c.height;
    g.translate(c.offsetX + c.width / 2, c.offsetY + c.height / 2);
    // The region was turned clockwise by `rotate` to pack it; turn it back.
    g.rotate((-c.rotate * Math.PI) / 180);
    g.drawImage(page, c.x, c.y, pw, ph, -pw / 2, -ph / 2, pw, ph);
    if (c.pma) {
      const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
      unpremultiplyPixels(pixels.data);
      g.resetTransform();
      g.putImageData(pixels, 0, 0);
    }
    images.set(c.name, { src: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height });
  }
  return { images, missingPages: [...missingPages] };
}

/**
 * Import the skeleton among `files`. Returns the files it did not use (so the caller can import them the usual way),
 * or null when there was no skeleton.
 */
export async function importForeignSkeleton(files: File[]): Promise<File[] | null> {
  const c = await classify(files);
  if (!c.skeletons.length) return null;
  if (c.skeletons.length > 1) toast(`Importing ${c.skeletons[0].file.name}; drop the other skeletons one at a time.`);
  const sk = c.skeletons[0];

  // Images by path and by name, for loose files and atlas pages.
  const loose = new Map<string, SourceImage>();
  const pageSrc = new Map<string, string>();
  for (const f of c.images) {
    const src = await readFileAsDataUrl(f);
    const { width, height } = await imageSize(src);
    const p = pathOf(f);
    pageSrc.set(f.name, src);
    pageSrc.set(p, src);
    const img = { src, width, height };
    loose.set(stem(p), img);
    // Paths relative to an "images" folder next to the JSON, as the data refers to them.
    const m = /(?:^|\/)images\/(.+)$/.exec(stem(p));
    if (m) loose.set(m[1], img);
    loose.set(stem(f.name), img);
  }
  const images = new Map(loose);
  const notes: string[] = [];
  for (const a of c.atlases) {
    const parsed = parseSpineAtlas(a.text);
    const cut = await cutAtlas(parsed.crops, pageSrc);
    for (const [k, v] of cut.images) images.set(k, v);
    if (cut.missingPages.length) notes.push(`Atlas pages not found: ${cut.missingPages.join(", ")} (drop them with the atlas).`);
  }

  for (const t of c.texJson) {
    const parsed = parseDragonBonesAtlas(t.json as object);
    // The page is named in the atlas; DragonBones exports it next to the JSON as <name>_tex.png.
    const pages = new Map(pageSrc);
    const fallback = pageSrc.get(t.file.name.replace(/\.json$/i, ".png"));
    if (fallback && !pages.has(parsed.page)) pages.set(parsed.page, fallback);
    const cut = await cutAtlas(parsed.crops, pages);
    for (const [k, v] of cut.images) images.set(k, v);
    if (cut.missingPages.length) notes.push(`Atlas page not found: ${cut.missingPages.join(", ")} (drop it with ${t.file.name}).`);
  }

  let result: ImportResult;
  const name = stem(sk.file.name).split("/").pop()!.replace(/[-_](ske|skeleton)$/i, "");
  try {
    result = sk.kind === "dragonbones" ? importDragonBones(sk.json as object, images, { name }) : importSpine(sk.json as object, images, { name });
  } catch (e) {
    toast(`Couldn't import ${sk.file.name}: ${(e as Error).message}`, "error");
    return c.rest;
  }
  const { doc, warnings, missingImages } = result;
  if (missingImages.length) notes.push(`${missingImages.length} image${missingImages.length === 1 ? " was" : "s were"} not found, first: ${missingImages[0]}. Drop the .atlas with its pages, or the images folder.`);
  notes.push(...warnings);

  const r = await askForm({
    title: `Import ${sk.file.name}`,
    message: `${doc.skeleton.bones.length} bones · ${doc.skeleton.slots.length} slots · ${doc.skeleton.skins.length} skin${doc.skeleton.skins.length === 1 ? "" : "s"} · ${doc.animations.length} animation${doc.animations.length === 1 ? "" : "s"} · ${doc.images.length} image${doc.images.length === 1 ? "" : "s"}.${notes.length ? `\n\n${notes.slice(0, 8).map((n) => `• ${n}`).join("\n")}${notes.length > 8 ? `\n• …and ${notes.length - 8} more` : ""}` : ""}`,
    confirmLabel: "Import",
    fields: [
      {
        key: "into",
        type: "choice",
        label: "Open as",
        value: "new",
        options: [
          { value: "new", label: "A new project", description: "Replaces what is open (you are asked to save first)" },
          { value: "merge", label: "Part of this project", description: "Pick animations, skins or the whole skeleton to bring in" },
        ],
      },
    ],
  });
  if (!r) return c.rest;
  if (r.into === "merge") openImportDialogWith(doc, `${name}.obone`);
  else {
    if (!(await confirmDiscard("Importing a skeleton"))) return c.rest;
    loadDocument(doc, `${name}.obone`);
    toast(`Imported ${name}: ${doc.skeleton.bones.length} bones, ${doc.animations.length} animation${doc.animations.length === 1 ? "" : "s"}.`);
  }
  for (const w of notes) console.info(`[import ${sk.file.name}] ${w}`);
  return c.rest;
}

/** ☰ Menu → Import skeleton…: pick the skeleton JSON with its atlas and images (or its images folder's files). */
export function pickForeignSkeleton() {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".json,.atlas,.txt,.png,.jpg,.jpeg,.webp,application/json,image/*";
  input.onchange = () => {
    const files = Array.from(input.files ?? []);
    if (!files.length) return;
    void importForeignSkeleton(files).then((rest) => {
      if (rest === null) toast("No skeleton JSON among the picked files.", "error");
    });
  };
  input.click();
}
