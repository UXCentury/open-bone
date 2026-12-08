import { existsSync } from "node:fs";
import { decodeImage } from "./image-load.ts";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { FONT_MIME, type OpenBoneDocument, applyAutoRig, planAutoRig, findProblems, fontNameFromFile, isTrimmed, parseDocument, readFontMeta, registry, serialize, summarize, validate } from "@openbone/core";
import type { ScriptHost } from "@openbone/runtime";
import { createQuickJsHost } from "@openbone/scripting";
import { z } from "zod";
import { GUIDE } from "./guide.ts";
import { atlasBuildOptions } from "@openbone/render-canvas";
import { atlasSettingsShape } from "./atlas-schema.ts";
import { audioDuration } from "./audio-meta.ts";
import { MAX_INLINE_GIF, contactSheet, packAtlasFull, pose, renderGif, renderPng } from "./render.ts";
import { ProjectSession } from "./session.ts";
import { importSkeletonFile, partMasks } from "./skeleton-import.ts";
import { registerExtraTools } from "./tools-extra.ts";
import { registerImageTools } from "./tools-image.ts";

export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 1) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }] });

export const stepSchema = z.object({
  advance: z.number().min(0).optional().describe("Seconds to advance after applying this step (default 1/30)"),
  setInputs: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).optional(),
  fire: z.array(z.string()).optional().describe("Trigger inputs to fire"),
  pointer: z
    .object({ type: z.enum(["down", "up", "move"]), x: z.number(), y: z.number() })
    .optional()
    .describe("Pointer event in ARTBOARD pixels (y-down, top-left origin)"),
});

export interface ServerOptions {
  session?: ProjectSession;
  scriptHost?: ScriptHost;
}

export function createServer(opts: ServerOptions = {}) {
  const session = opts.session ?? new ProjectSession();
  let host: ScriptHost | undefined = opts.scriptHost;
  const scriptHost = async () => (host ??= await createQuickJsHost({ timeoutMs: 50 }));

  const server = new McpServer(
    { name: "openbone", version: "0.4.18" },
    {
      instructions:
        "OpenBone: 2D skeletal animation + interactive state machines. Read the openbone://guide resource (or call get_guide) first. Start with new_project or open_project; edit with the add_*/update_*/set_keys tools; verify with render_frame and simulate_state_machine.",
    },
  );

  /** Read another project for import or retargeting; its relative asset paths are made relative to this project. */
  async function readSourceProject(file: string, baseDir: string): Promise<Record<string, unknown>> {
    const abs = path.resolve(baseDir, file);
    const d: OpenBoneDocument = parseDocument(new Uint8Array(await readFile(abs)));
    const rebase = (src: string) => (/^(data:|https?:|blob:)/.test(src) || path.isAbsolute(src) ? src : path.relative(baseDir, path.join(path.dirname(abs), src)).split(path.sep).join("/"));
    for (const im of d.images) if (im.src) im.src = rebase(im.src);
    for (const a of d.audio?.assets ?? []) if (a.src) a.src = rebase(a.src);
    for (const f of d.fonts ?? []) if (f.src) f.src = rebase(f.src);
    return d as unknown as Record<string, unknown>;
  }

  // ---------- Generated edit tools (one per core op) ----------
  for (const def of registry.values()) {
    server.registerTool(
      snake(def.name),
      { title: def.name, description: `[${def.group}] ${def.description}`, inputSchema: def.schema.shape },
      async (args: Record<string, unknown>) => {
        try {
          // `document` (import_data, retarget_animations) may be a project file's path instead of its contents.
          if ("document" in def.schema.shape && typeof args.document === "string" && !args.document.trimStart().startsWith("{"))
            args = { ...args, document: await readSourceProject(args.document, session.baseDir) };
          const result = session.store.apply(def.name, args);
          await session.maybeAutosave();
          return text({ ok: true, ...(result && typeof result === "object" ? result : { result }) });
        } catch (e) {
          return fail(e);
        }
      },
    );
  }

  // ---------- Project tools ----------
  server.registerTool(
    "new_project",
    {
      description:
        "Start a new empty project (root bone only). With `path` (.obone), it is saved and autosaved after every edit. An existing file at `path` is never replaced unless `overwrite` is true: use open_project to edit it.",
      inputSchema: {
        name: z.string(),
        path: z.string().optional(),
        overwrite: z.boolean().default(false).describe("Replace an existing file at `path` (its contents are lost)"),
        width: z.number().positive().default(800),
        height: z.number().positive().default(600),
        originX: z.number().optional(),
        originY: z.number().optional(),
        background: z.string().nullable().optional(),
      },
    },
    async (a) => {
      try {
        if (a.path && !a.overwrite && existsSync(path.resolve(a.path)))
          throw new Error(`${a.path} already exists: open it with open_project, or pass overwrite: true to replace it`);
        session.newProject(a.name, a.path ?? null, {
          width: a.width,
          height: a.height,
          originX: a.originX ?? a.width / 2,
          originY: a.originY ?? a.height * 0.75,
          background: a.background ?? null,
        });
        if (session.filePath) await session.save();
        return text({ ok: true, path: session.filePath, rootBone: session.doc.skeleton.bones[0].id });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "open_project",
    { description: "Open an .obone file.", inputSchema: { path: z.string() } },
    async (a) => {
      try {
        await session.open(a.path);
        return text(summarize(session.doc));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "import_skeleton",
    {
      description:
        "Open a skeleton made in another 2D animation tool as the project: skeleton JSON in the 3.8–4.2 layout (bones, slots, skins, meshes, IK/transform/path/physics constraints, events, animations) with its texture atlas (`.atlas` text + page images, found next to the JSON by name) or a folder of loose images; or a DragonBones 5.x `_ske.json` with its `_tex.json` and `_tex.png`. Images are embedded. Returns what came over and notes about anything approximated. With `path` the project is saved there (never over an existing file unless `overwrite`). To bring only some animations or skins into the open project instead, import to a file and use import_data with that file.",
      inputSchema: {
        file: z.string().describe("The skeleton .json"),
        atlas: z.string().optional().describe("The .atlas file (default: <name>.atlas next to the JSON)"),
        images: z.string().optional().describe("Folder of loose images (default: the data's images path, else images/ next to the JSON)"),
        armature: z.string().optional().describe("DragonBones files with several armatures: the one to import (default: named like the file, else the biggest)"),
        path: z.string().optional().describe("Save the new project here (.obone)"),
        overwrite: z.boolean().default(false),
      },
    },
    async (a) => {
      try {
        if (a.path && !a.overwrite && existsSync(path.resolve(a.path))) throw new Error(`${a.path} already exists: pass overwrite: true to replace it`);
        const r = await importSkeletonFile(a.file, { atlas: a.atlas, images: a.images, armature: a.armature });
        session.store.load(r.doc);
        session.filePath = a.path ? path.resolve(a.path) : null;
        if (session.filePath) await session.save();
        const d = r.doc;
        return text({
          ok: true,
          path: session.filePath,
          atlas: r.atlas,
          imageDir: r.imageDir,
          bones: d.skeleton.bones.length,
          slots: d.skeleton.slots.length,
          skins: d.skeleton.skins.map((s) => s.name),
          animations: d.animations.map((x) => x.name),
          images: d.images.length,
          missingImages: r.missingImages,
          notes: r.warnings,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "auto_rig",
    {
      description:
        "AutoRig: build a skeleton for a character made of separate image parts (e.g. a layered PSD imported as one slot per layer, all on the root). Parts are recognised by slot name (head, neck, torso/chest, pelvis/hips, upper arm, forearm, hand, thigh, shin, foot, left/right/l/r; hair, tail, skirt, cape… hang off their usual part) and by where their pixels overlap. Each part gets a bone from its joint to its far end, slots move onto their bones without moving on screen, small details (eyes, mouth) share their part's bone, and legs get 2-bone IK with a foot target. One undo step. Returns the bones made, each part's label and parent, and warnings. Check with render_frame and pose_bones.",
      inputSchema: {
        slots: z.array(z.string()).optional().describe("Slot ids or names to rig (default: every slot showing a region or mesh)"),
        ik: z.boolean().default(true).describe("Leg IK (thigh + shin) with foot target bones"),
        details: z.enum(["share", "bones"]).default("share").describe("share: small parts inside another part use its bone; bones: every part gets one"),
        root: z.string().optional().describe("Bone to build under (default: the parts' common bone, else the root)"),
        dryRun: z.boolean().default(false).describe("Only return the plan"),
      },
    },
    async (a) => {
      try {
        const masks = await partMasks(session);
        const plan = planAutoRig(session.doc, { slots: a.slots, ik: a.ik, details: a.details, root: a.root, masks });
        const parts = plan.parts.map((p) => ({ ...p }));
        if (a.dryRun) return text({ ok: true, dryRun: true, bones: plan.bones.map((b) => ({ name: b.name, parent: b.parent })), parts, ik: plan.ik, warnings: plan.warnings });
        const r = applyAutoRig(session.store, plan);
        await session.maybeAutosave();
        return text({ ok: true, ...r, bones: plan.bones.map((b) => ({ name: b.name, parent: b.parent })), ik: plan.ik.map((k) => k.name), parts });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "save_project",
    { description: "Save the project (optionally to a new path).", inputSchema: { path: z.string().optional() } },
    async (a) => {
      try {
        return text({ ok: true, path: await session.save(a.path) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool("get_guide", { description: "How to use OpenBone tools: coordinate system, workflow, examples." }, async () => text(GUIDE));

  server.registerTool("get_summary", { description: "Readable outline of the open project: bones, slots, animations, state machines." }, async () =>
    text(summarize(session.doc)),
  );

  server.registerTool(
    "get_document",
    {
      description: "Raw JSON of the open document or one section of it.",
      inputSchema: { section: z.enum(["all", "skeleton", "animations", "stateMachines", "scripts", "events", "images"]).default("all") },
    },
    async (a) => {
      const d = session.doc;
      if (a.section === "all") return text(serialize(d, false));
      if (a.section === "images") return text(d.images.map(({ src, ...rest }) => ({ ...rest, src: src.startsWith("data:") ? `${src.slice(0, 40)}…` : src })));
      return text(JSON.stringify(d[a.section]));
    },
  );

  server.registerTool(
    "validate",
    {
      description:
        "Check the document for broken references and problems. Issues with a `fix` can be repaired by calling the tool `fix.tool` with `fix.args` (the editor's one-click fix). With hints: true, also lists advisory hints (unused images, empty skins/animations, settings with no effect) that never block an export.",
      inputSchema: { hints: z.boolean().default(false).describe("Also list advisory hints") },
    },
    async (a) => {
      const issues = a.hints ? findProblems(session.doc) : validate(session.doc);
      return text(issues.length ? issues : "No issues found.");
    },
  );

  server.registerTool("undo", { description: "Undo the last edit." }, async () => {
    const ok = session.store.undo();
    await session.maybeAutosave();
    return text({ ok });
  });
  server.registerTool("redo", { description: "Redo the last undone edit." }, async () => {
    const ok = session.store.redo();
    await session.maybeAutosave();
    return text({ ok });
  });

  server.registerTool(
    "import_image",
    {
      description:
        "Import a PNG/JPG/WebP from disk as an image asset (size detected). Stored as a path relative to the project file, or embedded when `embed` is true or the project is unsaved.",
      inputSchema: { path: z.string(), name: z.string().optional(), embed: z.boolean().default(false) },
    },
    async (a) => {
      try {
        const abs = path.resolve(a.path);
        const buf = await readFile(abs);
        const img = await decodeImage(buf);
        const ext = path.extname(abs).slice(1).toLowerCase().replace("jpg", "jpeg");
        const src =
          a.embed || !session.filePath
            ? `data:image/${ext};base64,${buf.toString("base64")}`
            : path.relative(session.baseDir, abs).split(path.sep).join("/");
        const result = session.store.apply("addImage", {
          name: a.name ?? path.basename(abs, path.extname(abs)),
          src,
          width: img.width,
          height: img.height,
        });
        await session.maybeAutosave();
        return text({ ok: true, ...(result as object), width: img.width, height: img.height });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "import_font",
    {
      description:
        "Import a font file (TTF/OTF; WOFF/WOFF2 work on the web only) from disk as a font asset. Its family, weight and style are read from the file unless given. Texts whose font list names that family draw with it in the editor, render_frame, exports and every runtime, before installed fonts, so text looks the same everywhere. Stored as a path relative to the project file, or embedded when `embed` is true or the project is unsaved.",
      inputSchema: {
        path: z.string(),
        family: z.string().optional().describe("Family name texts use (default: the family in the file)"),
        weight: z.number().int().min(100).max(1000).optional(),
        style: z.enum(["normal", "italic"]).optional(),
        name: z.string().optional(),
        embed: z.boolean().default(false),
      },
    },
    async (a) => {
      try {
        const abs = path.resolve(a.path);
        const buf = await readFile(abs);
        const ext = path.extname(abs).slice(1).toLowerCase();
        const meta = readFontMeta(new Uint8Array(buf));
        const src = a.embed || !session.filePath ? `data:${FONT_MIME[ext] ?? "font/otf"};base64,${buf.toString("base64")}` : path.relative(session.baseDir, abs).split(path.sep).join("/");
        const family = a.family ?? meta?.family ?? fontNameFromFile(abs);
        const result = session.store.apply("addFont", {
          name: a.name ?? fontNameFromFile(abs),
          family,
          src,
          weight: a.weight ?? meta?.weight ?? 400,
          style: a.style ?? meta?.style ?? "normal",
        });
        await session.maybeAutosave();
        return text({ ok: true, ...(result as object), family, hint: `Use it with update_attachment … font: "${family}, serif" (or add_text font).` });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "import_audio",
    {
      description:
        "Import a WAV/MP3/OGG/FLAC file from disk (its duration is read from the file) as an audio asset plus a sound of the same name (on the sfx bus unless `bus` is given). Stored as a path relative to the project file, or embedded when `embed` is true or the project is unsaved. Then play it with add_audio_key, set_event_sound, set_state_sound or a playSound listener action.",
      inputSchema: {
        path: z.string(),
        name: z.string().optional(),
        embed: z.boolean().default(false),
        bus: z.string().optional(),
        loop: z.boolean().default(false),
      },
    },
    async (a) => {
      try {
        const abs = path.resolve(a.path);
        const buf = await readFile(abs);
        const ext = path.extname(abs).slice(1).toLowerCase();
        const mime = ext === "mp3" ? "audio/mpeg" : ext === "wav" ? "audio/wav" : ext === "ogg" || ext === "oga" ? "audio/ogg" : `audio/${ext}`;
        const src = a.embed || !session.filePath ? `data:${mime};base64,${buf.toString("base64")}` : path.relative(session.baseDir, abs).split(path.sep).join("/");
        const duration = audioDuration(buf);
        const result = session.store.apply("addAudio", {
          name: a.name ?? path.basename(abs, path.extname(abs)),
          src,
          duration,
          loop: a.loop,
          ...(a.bus ? { bus: a.bus } : {}),
        });
        await session.maybeAutosave();
        return text({ ok: true, ...(result as object), duration });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "pack_atlas",
    {
      description:
        "Pack every image into texture atlas pages (embedded PNGs, or JPEGs) and store them with set_atlas, so renderers draw packed images (and shapes) from one texture: fewer WebGL draw calls. Re-run after adding images. With stripImageSources the file carries only the pages. Identical images are stored once (alias) and blank ones take no space (ignoreBlank) by default; filterMin/filterMag/wrapX/wrapY/pixelFormat are written for runtimes; debug outlines every region.",
      inputSchema: {
        ...atlasSettingsShape,
        stripImageSources: z.boolean().default(false),
      },
    },
    async (a) => {
      try {
        if (!session.doc.images.length) throw new Error("No images to pack");
        const { stripImageSources, scales, ...settings } = a;
        if (scales?.length) throw new Error("pack_atlas stores one atlas in the project; use export_file with format atlas for several scales");
        const { atlas, warnings } = await packAtlasFull(session, session.doc, atlasBuildOptions(settings));
        session.store.apply("setAtlas", { atlas, stripImageSources });
        await session.maybeAutosave();
        const shared = atlas.regions.length - new Set(atlas.regions.map((r) => `${r.page}:${r.x},${r.y}`)).size;
        return text({
          ok: true,
          pages: atlas.pages.map((p) => `${p.id} ${p.width}x${p.height}`),
          regions: atlas.regions.length,
          rotated: atlas.regions.filter((r) => r.rotated).length,
          trimmed: atlas.regions.filter((r) => isTrimmed(r) && !r.empty).length,
          polygons: atlas.regions.filter((r) => r.polygon).length,
          aliased: Math.max(0, shared - Math.max(0, atlas.regions.filter((r) => r.empty).length - 1)),
          blank: atlas.regions.filter((r) => r.empty).length,
          premultipliedAlpha: !!atlas.premultipliedAlpha,
          scale: atlas.scale ?? 1,
          ...(warnings.length ? { warnings } : {}),
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------- Preview / verification ----------
  server.registerTool(
    "render_frame",
    {
      description:
        "Render the artboard to a PNG you can look at. Setup pose by default; or an animation at `time`; or a state machine after `steps`. Bones are drawn as blue wedges, bounding boxes dashed orange, clipping masks dashed violet.",
      inputSchema: {
        animation: z.string().optional(),
        time: z.number().min(0).optional(),
        stateMachine: z.string().optional().describe("State machine name (empty string = first)"),
        steps: z.array(stepSchema).optional(),
        skin: z.string().optional().describe("Skin (outfit) name to show; default skin only when omitted"),
        scale: z.number().positive().max(4).default(1),
        showBones: z.boolean().default(true),
        showBoundingBoxes: z.boolean().default(true),
        wireframe: z.boolean().default(false),
      },
    },
    async (a) => {
      try {
        const needsScripts = a.stateMachine !== undefined || !!a.steps;
        const { png, log } = await renderPng(session, a, needsScripts ? await scriptHost() : null);
        return {
          content: [
            { type: "image" as const, data: png.toString("base64"), mimeType: "image/png" },
            ...(log.length ? [{ type: "text" as const, text: log.join("\n") }] : []),
          ],
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "render_gif",
    {
      description: "Render an animated GIF of an animation or state machine run, saved to `out` (and returned as an image).",
      inputSchema: {
        animation: z.string().optional(),
        stateMachine: z.string().optional(),
        skin: z.string().optional().describe("Skin (outfit) name to show; default skin only when omitted"),
        steps: z.array(stepSchema).optional().describe("State machine inputs over time (each step's advance is its duration)"),
        duration: z.number().positive().max(20).default(2),
        fps: z.number().int().min(1).max(60).default(20),
        scale: z.number().positive().max(2).default(0.5),
        showBones: z.boolean().default(false),
        out: z.string().optional().describe("Output path (default next to the project)"),
      },
    },
    async (a) => {
      try {
        let sheet: ReturnType<typeof contactSheet> | undefined;
        const gif = await renderGif(session, a, await scriptHost(), (canvas, i, count) => {
          sheet ??= contactSheet(canvas.width, canvas.height, count);
          sheet.add(canvas, i);
        });
        const { writeFile } = await import("node:fs/promises");
        const out = path.resolve(session.baseDir, a.out ?? `${(a.animation ?? a.stateMachine ?? "preview").replace(/\W+/g, "_")}.gif`);
        await writeFile(out, gif);
        const saved = `Saved ${out} (${(gif.length / 1024).toFixed(0)} KB)`;
        if (gif.length <= MAX_INLINE_GIF || !sheet)
          return { content: [{ type: "text" as const, text: saved }, { type: "image" as const, data: gif.toString("base64"), mimeType: "image/gif" }] };
        const at = sheet.picks.map((f) => `${(f / a.fps).toFixed(2)}s`).join(", ");
        return {
          content: [
            {
              type: "text" as const,
              text: `${saved}. Too big to return inline (limit ${MAX_INLINE_GIF / 1048576} MB), so here are frames at ${at}, left to right, top to bottom. Lower fps, scale or duration for an inline GIF.`,
            },
            { type: "image" as const, data: sheet.png().toString("base64"), mimeType: "image/png" },
          ],
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "simulate_state_machine",
    {
      description:
        "Run a state machine headlessly through steps (set inputs, fire triggers, pointer events, advance time) and get a log of state changes, events, input changes, audio commands and script output. Use to test interactivity.",
      inputSchema: { stateMachine: z.string().optional(), steps: z.array(stepSchema).min(1) },
    },
    async (a) => {
      try {
        const { log } = pose(session.doc, { stateMachine: a.stateMachine ?? "", steps: a.steps }, await scriptHost());
        return text(log.join("\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "inspect_pose",
    {
      description: "World positions/rotations of bones (skeleton space, y-up) for the setup pose or an animation at a time.",
      inputSchema: { animation: z.string().optional(), time: z.number().min(0).optional(), bones: z.array(z.string()).optional() },
    },
    async (a) => {
      try {
        const { inst } = pose(session.doc, { animation: a.animation, time: a.time });
        const list = inst.skeleton.bones.filter((b) => !a.bones || a.bones.includes(b.data.name) || a.bones.includes(b.data.id));
        const r = (n: number) => Math.round(n * 100) / 100;
        return text(
          list.map((b) => ({
            bone: b.data.name,
            worldX: r(b.world.x),
            worldY: r(b.world.y),
            worldRotation: r(b.worldRotation),
            local: { x: r(b.x), y: r(b.y), rotation: r(b.applied.rotation) },
          })),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------- Resources & prompts ----------
  server.registerResource("guide", "openbone://guide", { mimeType: "text/markdown", description: "Agent authoring guide" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: GUIDE }],
  }));
  server.registerResource("document", "openbone://document", { mimeType: "application/json", description: "The open document" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: serialize(session.doc) }],
  }));
  server.registerResource("summary", "openbone://summary", { mimeType: "text/plain", description: "Outline of the open document" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/plain", text: summarize(session.doc) }],
  }));

  registerExtraTools(server, session, scriptHost);
  registerImageTools(server, session);

  server.registerPrompt(
    "rig_character",
    { description: "Rig and animate a character", argsSchema: { description: z.string(), path: z.string() } },
    (a) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Using the OpenBone tools, create a project at ${a.path} and build: ${a.description}.\nRead get_guide first. Build the bone hierarchy, add shapes or images, add IK for limbs, create idle and walk animations that loop cleanly, then a state machine with a 'speed' number input blending idle→walk. Check with render_frame after each major step.`,
          },
        },
      ],
    }),
  );
  server.registerPrompt(
    "interactive_button",
    { description: "Build an interactive animated button", argsSchema: { label: z.string(), path: z.string() } },
    (a) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Using the OpenBone tools, create a project at ${a.path}: an animated "${a.label}" button with idle, hover and press states driven by pointer listeners on a bounding box, and a 'clicked' event reported on click. Verify with simulate_state_machine using pointer steps, then render_frame.`,
          },
        },
      ],
    }),
  );

  return { server, session };
}

/** Seconds of PCM audio in a WAV file (0 for other formats or unreadable headers). */
