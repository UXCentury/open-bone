import { readFile, stat, writeFile } from "node:fs/promises";
import { decodeImage } from "./image-load.ts";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createCanvas } from "@napi-rs/canvas";
import {
  type MouthShape,
  POSE_SOURCES,
  type PoseTrack,
  type TracePlacement,
  guessMouthMapping,
  guessPoseMapping,
  lipSync,
  meshUvAffine,
  poseToKeys,
  slotAttachments,
  traceMesh,
} from "@openbone/core";
import { OpenBoneInstance, type ScriptHost, Skeleton, applyAnimation, bakeConstraints, findLoop, lockFeet, poseChainFrom, smoothKeys, solvePose } from "@openbone/runtime";
import { z } from "zod";
import { atlasSettingsSchema } from "./atlas-schema.ts";
import { EXPORT_FORMATS, assetBytes, exportBaseName, exportFile } from "./export.ts";
import type { ProjectSession } from "./session.ts";

/**
 * MCP tools for what the editor does beyond plain ops: every export format, automatic mesh tracing, lip sync, the
 * Pose tool (IK drag) and skeleton stats.
 */

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 1) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }] });

/** Mono samples of a PCM WAV (8/16/24/32-bit int or 32-bit float). */
function decodeWav(b: Buffer): { samples: Float32Array; rate: number } {
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error("Lip sync reads WAV files (convert MP3/OGG to WAV first)");
  let p = 12;
  let fmt = { format: 1, channels: 1, rate: 44100, bits: 16 };
  while (p + 8 <= b.length) {
    const id = b.toString("ascii", p, p + 4);
    const size = b.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { format: b.readUInt16LE(p + 8), channels: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    else if (id === "data") {
      const bytes = fmt.bits / 8;
      const n = Math.floor(size / bytes / fmt.channels);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (let c = 0; c < fmt.channels; c++) {
          const o = p + 8 + (i * fmt.channels + c) * bytes;
          v +=
            fmt.format === 3 ? b.readFloatLE(o) : fmt.bits === 8 ? (b[o] - 128) / 128 : fmt.bits === 16 ? b.readInt16LE(o) / 32768 : fmt.bits === 24 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648;
        }
        samples[i] = v / fmt.channels;
      }
      return { samples, rate: fmt.rate };
    }
    p += 8 + size + (size % 2);
  }
  throw new Error("WAV file has no audio data");
}

const stepSchema = z.object({
  advance: z.number().min(0).optional(),
  setInputs: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).optional(),
  fire: z.array(z.string()).optional(),
  pointer: z.object({ type: z.enum(["down", "up", "move"]), x: z.number(), y: z.number() }).optional(),
});

export function registerExtraTools(server: McpServer, session: ProjectSession, scriptHost: () => Promise<ScriptHost>) {
  const commit = async () => session.maybeAutosave();

  // ---------------- export ----------------
  server.registerTool(
    "export_file",
    {
      description:
        "Export the project like the editor's Export dialog (same code as `openbone export`). Formats: obone (whole project; embed: true makes it self-contained), json / obonb (runtime data: picked animations, state machines; obonb is binary; pack: true embeds a texture atlas), atlas (ZIP: runtime JSON + atlas pages as PNG/JPEG files; atlas.scales gives one data file + page set per scale), png / jpeg (one frame, or a ZIP of every frame with sequence: true), apng, gif, psd (one layer per frame), avi / mov (Motion-JPEG video with the run's sound), mp4 (H.264 + AAC) / webm (VP9 + Opus) through ffmpeg on the PATH, spritesheet (engine packs: engine unity | godot | flutter | generic; one clip per animation), web (the <openbone-player> library + animation + demo page as a ZIP, or one self-contained HTML file with singleFile). Atlas settings (`atlas`, same as pack_atlas): padding, maxSize / maxWidth / maxHeight, minWidth / minHeight, powerOfTwo, square, multipleOf4, rotate, scale or scales, stripWhitespace, polygons, premultipliedAlpha, alias, ignoreBlank, alphaThreshold, edgePadding, duplicatePadding, bleed, filterMin / filterMag, wrapX / wrapY, pixelFormat, pageFormat (png | jpeg) + jpegQuality, resample, debug. Frames come from `animation` (default the first) or a state machine run (`stateMachine` + `steps`). Writes to `out` (default next to the project) and returns the path and size.",
      inputSchema: {
        format: z.enum(EXPORT_FORMATS),
        out: z.string().optional().describe("Output path (default <project>.<ext> next to the project)"),
        animation: z.string().optional(),
        stateMachine: z.string().optional(),
        steps: z.array(stepSchema).optional(),
        skin: z.string().optional(),
        animations: z.array(z.string()).optional().describe("json/obonb/atlas: animations to keep (names; default all marked for export). spritesheet: clips (default all exported animations)"),
        stateMachines: z.array(z.string()).optional().describe("json/obonb/atlas: state machines to keep (default all)"),
        duration: z.number().positive().max(60).optional().describe("Seconds (default the animation's length, or 2 for state machines)"),
        fps: z.number().int().min(1).max(60).default(30),
        scale: z.number().positive().max(4).default(1),
        transparent: z.boolean().default(false).describe("Transparent background (png, apng, gif, psd, spritesheet)"),
        sequence: z.boolean().default(false).describe("png/jpeg: every frame in a ZIP instead of one frame"),
        time: z.number().min(0).default(0).describe("png/jpeg single frame: time in the animation"),
        engine: z.enum(["unity", "godot", "flutter", "generic"]).default("generic"),
        singleFile: z.boolean().default(false).describe("web: one HTML file (works from file://)"),
        minify: z.boolean().default(true).describe("web: minified player"),
        fit: z.enum(["contain", "cover", "auto", "none"]).optional().describe("web: how the artboard fits the player (default contain)"),
        clip: z.boolean().optional().describe("web: false draws past the artboard's edges (default: clipped to the artboard)"),
        fullscreenFit: z.enum(["auto", "cover", "contain", "none", "same"]).optional().describe("web: fit while full screen (default auto)"),
        binary: z.boolean().optional().describe("web: animation as .obonb (default true); atlas: runtime data as .obonb instead of .json (default false)"),
        pack: z.boolean().default(false).describe("json/obonb/web: pack images into an embedded texture atlas"),
        audio: z.boolean().default(true).describe("avi/mov/mp4/webm: include the sound the run plays (WAV decodes always; MP3/OGG/FLAC and the mp4/webm encoders need ffmpeg on the PATH)"),
        quality: z.number().min(0).max(1).optional().describe("mp4/webm: quality 0..1 (default 0.85)"),
        embed: z
          .boolean()
          .default(false)
          .describe("obone/json/obonb: embed every image and audio file in the file, so it opens on its own anywhere (e.g. a copy to open in the web editor, which can't read files next to it)"),
        atlas: atlasSettingsSchema
          .optional()
          .describe("Texture atlas settings for atlas / pack"),
      },
    },
    async (a) => {
      try {
        const r = await exportFile(session, a, scriptHost);
        const out = path.resolve(session.baseDir, a.out ?? `${exportBaseName(session)}${r.suffix}.${r.ext}`);
        await writeFile(out, r.bytes);
        return text(`Saved ${out} (${(r.bytes.length / 1024).toFixed(1)} KB)${r.note}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- trace mesh ----------------
  server.registerTool(
    "trace_mesh",
    {
      description:
        "Trace a mesh from an image's visible pixels (like the editor's Trace mesh / Re-trace outline): less transparent area is drawn and the mesh can bend. On a region: replaces it with a mesh in the same place, size, rotation and tint. On a mesh: re-traces it where it sits (same image mapping) and binds it again to the same bones with automatic weights (or to `bones`), with as many influences per vertex as before; its deform keys no longer apply. maxHull: outline detail cap (16 simple, 48 balanced, 96+ detailed); tolerance: how closely the outline follows the edge in image pixels (default 1% of the image's longer side; 1–2 for detailed edges like hair or feet); interior: about N×N inner vertices for bending (0 = outline only).",
      inputSchema: {
        slot: z.string(),
        attachment: z.string().optional().describe("Region or mesh attachment name (default the slot's current one)"),
        skin: z.string().optional().describe("Skin holding the attachment (default: where it is found)"),
        maxHull: z.number().int().min(3).max(200).default(48),
        interior: z.number().int().min(0).max(32).default(4),
        padding: z.number().min(0).max(32).default(2),
        threshold: z.number().int().min(0).max(254).default(8).describe("Alpha above this counts as visible"),
        tolerance: z
          .number()
          .positive()
          .max(64)
          .optional()
          .describe("Outline simplification in image pixels (smaller follows the edge more closely; default 1% of the image's longer side). maxHull only caps the count."),
        bones: z.array(z.string()).min(1).optional().describe("Re-tracing a mesh: bind to these bones instead of the ones it used"),
        falloff: z.number().positive().optional().describe("Re-tracing a weighted mesh: automatic weights falloff (default 2; higher = sharper)"),
      },
    },
    async (a) => {
      try {
        const doc = session.doc;
        const slot = doc.skeleton.slots.find((s) => s.name === a.slot || s.id === a.slot);
        if (!slot) throw new Error(`Slot "${a.slot}" not found`);
        const name = a.attachment ?? slot.attachment;
        const skinId = a.skin ? doc.skeleton.skins.find((k) => k.id === a.skin || k.name === a.skin)?.id : undefined;
        if (a.skin && !skinId) throw new Error(`Skin "${a.skin}" not found`);
        const found = slotAttachments(doc, slot.id).find((x) => x.name === name && (!skinId || x.skin.id === skinId));
        const att = found?.attachment;
        if (!att || (att.type !== "region" && att.type !== "mesh")) throw new Error(`"${name}" on slot "${slot.name}" is not a region or mesh attachment`);
        if (att.type === "mesh" && att.linked) throw new Error(`"${att.name}" is a linked mesh: it uses its parent's shape, so re-trace the parent ("${att.linked.mesh}")`);
        if (att.type === "mesh") {
          const users = doc.skeleton.skins.flatMap((k) =>
            Object.values(k.attachments[slot.id] ?? {}).filter((x) => x.type === "mesh" && x.linked?.mesh === att.name && (x.linked.skin ?? found!.skin.id) === found!.skin.id),
          );
          if (users.length) throw new Error(`Linked meshes use this mesh's shape (${users.map((u) => u.name).join(", ")}): re-tracing would break them`);
        }
        const img = doc.images.find((i) => i.id === att.image);
        if (!img?.src) throw new Error("The image has no file of its own (packed in an atlas)");
        const el = await decodeImage(await session.readImageSrc(img.src));
        const c = createCanvas(el.width, el.height);
        const g = c.getContext("2d");
        g.drawImage(el, 0, 0);
        const px = g.getImageData(0, 0, el.width, el.height).data;
        const alpha = new Uint8ClampedArray(el.width * el.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = px[i * 4 + 3];
        const spacing = a.interior ? Math.max(6, Math.min(el.width, el.height) / a.interior) : 0;
        const opts = { maxHull: a.maxHull, padding: a.padding, threshold: a.threshold, interior: spacing, tolerance: a.tolerance };
        let placement: TracePlacement;
        let rebind: { bones: string[]; maxInfluences: number } | null = null;
        if (att.type === "region") placement = { x: att.x, y: att.y, width: att.width, height: att.height, scaleX: att.scaleX, scaleY: att.scaleY, rotation: att.rotation };
        else {
          const affine = meshUvAffine(att.vertices, att.uvs);
          if (!affine) throw new Error("Could not work out where this mesh's image sits");
          placement = { x: 0, y: 0, width: 1, height: 1, uvAffine: affine };
          const used = att.weights?.length ? [...new Set(att.weights.flatMap((inf) => inf.map((w) => w.bone)))] : [];
          const bones = a.bones ?? used;
          if (bones.length) rebind = { bones, maxInfluences: att.weights?.length ? Math.min(4, Math.max(1, ...att.weights.map((inf) => inf.length))) : 2 };
        }
        const mesh = traceMesh(alpha, el.width, el.height, placement, opts);
        if (!mesh) throw new Error("Nothing visible to trace in this image");
        session.store.transaction(att.type === "mesh" ? "re-trace mesh" : "trace mesh", (s) => {
          s.apply("deleteAttachment", { slot: slot.id, attachment: att.name, skin: found!.skin.id });
          s.apply("addMesh", { slot: slot.id, skin: found!.skin.id, name: att.name, image: att.image, ...mesh, color: att.color });
          if (rebind) s.apply("autoWeights", { slot: slot.id, attachment: att.name, skin: found!.skin.id, ...rebind, ...(a.falloff ? { falloff: a.falloff } : {}) });
        });
        await commit();
        const boundTo = rebind?.bones.map((id) => doc.skeleton.bones.find((b) => b.id === id || b.name === id)?.name ?? id);
        return text({ ok: true, retraced: att.type === "mesh", outline: mesh.hull, inner: mesh.vertices.length / 2 - mesh.hull, triangles: mesh.triangles.length / 3, ...(boundTo ? { boundTo } : {}) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- lip sync ----------------
  server.registerTool(
    "lip_sync",
    {
      description:
        "Lip sync: analyse a sound (WAV) and key a mouth slot's attachments to it, stepped, starting at `start` seconds in `animation` (created if missing); the sound is added to the animation's audio track. Six shapes: rest, closed (M/B/P), small, open, wide, round; the slot's attachment names are guessed per shape unless `mapping` is given.",
      inputSchema: {
        sound: z.string().describe("Sound name or id"),
        slot: z.string().describe("Mouth slot with one attachment per mouth shape"),
        animation: z.string().optional().describe("Animation name (default: a new 'lipsync <sound>' animation)"),
        start: z.number().min(0).default(0),
        mapping: z.record(z.enum(["rest", "closed", "small", "open", "wide", "round"]), z.string()).optional().describe("Shape → attachment name"),
      },
    },
    async (a) => {
      try {
        const doc = session.doc;
        const sound = doc.audio?.sounds.find((s) => s.name === a.sound || s.id === a.sound);
        if (!sound) throw new Error(`Sound "${a.sound}" not found`);
        const asset = doc.audio?.assets.find((x) => x.id === sound.asset);
        if (!asset) throw new Error("The sound has no audio file");
        const slot = doc.skeleton.slots.find((s) => s.name === a.slot || s.id === a.slot);
        if (!slot) throw new Error(`Slot "${a.slot}" not found`);
        const names = slotAttachments(doc, slot.id).map((x) => x.name);
        if (names.length < 2) throw new Error("The mouth slot needs two or more attachments (one per mouth shape)");
        const map = { ...guessMouthMapping(names), ...(a.mapping ?? {}) } as Record<MouthShape, string>;
        const { samples, rate } = decodeWav(await assetBytes(session, asset.src));
        const keys = lipSync(samples, rate, { fps: doc.fps });
        const speed = sound.rate ?? 1;
        const fps = doc.fps;
        const snap = (t: number) => Math.round(t * fps) / fps;
        const end = a.start + samples.length / rate / speed;
        let animName = a.animation ?? `lipsync ${sound.name}`;
        session.store.transaction("lip sync", (s) => {
          let anim = s.doc.animations.find((x) => x.name === animName || x.id === animName);
          if (!anim) {
            s.apply("createAnimation", { name: animName });
            anim = s.doc.animations.find((x) => x.name === animName)!;
          }
          animName = anim.name;
          const tl = anim.timelines.find((t) => t.target === "slot" && t.id === slot.id && t.property === "attachment");
          for (const k of [...((tl?.keys as { time: number }[]) ?? [])])
            if (k.time >= a.start - 1e-6 && k.time <= end + 1e-6) s.apply("deleteKey", { animation: anim.id, target: "slot", id: slot.id, property: "attachment", time: k.time });
          s.apply("setKeys", { animation: anim.id, target: "slot", id: slot.id, property: "attachment", keys: keys.map((k) => ({ time: snap(a.start + k.time / speed), value: map[k.shape], curve: "stepped" })) });
          s.apply("addAudioKey", { animation: anim.id, sound: sound.id, time: a.start });
          if (anim.duration > 0 && end > anim.duration) s.apply("updateAnimation", { animation: anim.id, duration: snap(end) });
        });
        await commit();
        const used = [...new Set(keys.map((k) => k.shape))].map((sh) => `${sh}→${map[sh]}`).join(", ");
        return text({ ok: true, animation: animName, keys: keys.length, seconds: Math.round((end - a.start) * 100) / 100, shapes: used });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- video to animation ----------------
  const poseOptions = {
    animation: z.string().optional().describe("Animation id or name; created if missing (default: a new '<video name>' animation)"),
    at: z.number().min(0).default(0).describe("Where the clip starts in the animation (seconds); keys already in its span are replaced"),
    mapping: z
      .record(z.string(), z.enum(POSE_SOURCES as [string, ...string[]]))
      .optional()
      .describe(
        "Bone (name or id) → body part it follows. Segments (rotation keys): leftUpperArm, leftForearm, leftHand, rightUpperArm, rightForearm, rightHand, leftThigh, leftShin, leftFoot, rightThigh, rightShin, rightFoot, spine, neck, head. Points (x/y keys): hips, leftWrist, rightWrist, leftAnkle, rightAnkle (for IK targets). Default: guessed from bone names; IK chain bones are left to their constraint and the IK target follows the ankle/wrist",
      ),
    frontSide: z.enum(["left", "right"]).default("left").describe("For side-view rigs named front-/back-: which side of the body the front bones are (used when guessing the mapping)"),
    mirror: z.boolean().default(false).describe("Flip the video left to right (and swap left and right)"),
    rootMotion: z.enum(["full", "inPlace", "off"]).default("full").describe("The hips bone: move with the body, in place (keep the bounce), or stay still"),
    mode: z.enum(["direction", "relative"]).default("direction").describe("direction: bones point along their body segment; relative: bones keep their setup angle at the first frame and turn by the segment's change"),
    smoothing: z.number().min(0).max(1).default(0.5).describe("Jitter filtering, 0 = raw, 1 = very smooth"),
    tolerance: z.number().min(0).default(1).describe("Key simplification in degrees / pixels; 0 = a key per frame"),
    fps: z.number().min(1).max(120).optional().describe("Key rate (default: the document's fps)"),
  };
  const applyPoseTrack = async (track: PoseTrack, a: { animation?: string; at: number; mapping?: Record<string, string>; frontSide: "left" | "right"; mirror: boolean; rootMotion: "full" | "inPlace" | "off"; mode: "direction" | "relative"; smoothing: number; tolerance: number; fps?: number }, fallbackName: string) => {
    let animation = a.animation ?? fallbackName;
    if (!a.animation) for (let i = 2; session.doc.animations.some((x) => x.name === animation); i++) animation = `${fallbackName} ${i}`;
    const res = poseToKeys(session.doc, track, {
      animation,
      at: a.at,
      mapping: (a.mapping as never) ?? guessPoseMapping(session.doc, { frontSide: a.frontSide }),
      mirror: a.mirror,
      rootMotion: a.rootMotion,
      mode: a.mode,
      smoothing: a.smoothing,
      tolerance: a.tolerance,
      fps: a.fps,
    });
    session.store.transaction("animate from video", (s) => {
      for (const o of res.ops) s.apply(o.op, o.args);
    });
    await commit();
    const bones = session.doc.skeleton.bones;
    return {
      ok: true,
      animation,
      seconds: Math.round(res.duration * 100) / 100,
      keys: res.keys,
      mapping: Object.fromEntries(Object.entries(res.mapping).map(([id, src]) => [bones.find((b) => b.id === id)?.name ?? id, src])),
      scale: Math.round(res.scale * 1e4) / 1e4,
      ...(res.warnings.length ? { warnings: res.warnings } : {}),
    };
  };

  server.registerTool(
    "animate_from_video",
    {
      description:
        "Video to animation: track a person's body in a video file (MP4/WebM/MOV, one person, body in view) and key the skeleton to it: limb bones point along the arms and legs, IK targets follow the ankles/wrists, a hips bone follows the body. Tracking runs in the connected OpenBone editor (the body tracker needs a browser), so the editor must be open and connected with ⚡ Connect MCP. Keys are simplified; one undo step. `saveTrack` writes the tracked body as JSON so animate_from_pose_track can map it again without the editor.",
      inputSchema: {
        path: z.string().describe("Video file, absolute or relative to the project"),
        start: z.number().min(0).optional().describe("Seconds into the video to start (default 0)"),
        end: z.number().min(0).optional().describe("Seconds into the video to stop (default: the end)"),
        saveTrack: z.string().optional().describe("Also save the tracked body to this .pose.json file"),
        ...poseOptions,
      },
    },
    async (a) => {
      try {
        if (!session.editor?.connected) throw new Error("Tracking a video needs the OpenBone editor: open it, press ⚡ Connect MCP, and try again (or use animate_from_pose_track with a saved track)");
        const file = path.resolve(session.baseDir, a.path);
        const size = (await stat(file)).size;
        if (size > 300 * 1024 * 1024) throw new Error("The video is over 300 MB: trim it to the part you need");
        const ext = path.extname(file).slice(1).toLowerCase();
        const mime = ({ mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska", ogv: "video/ogg" } as Record<string, string>)[ext] ?? "video/mp4";
        const track = (await session.editor.request("trackVideo", {
          name: path.basename(file),
          mime,
          base64: (await readFile(file)).toString("base64"),
          fps: a.fps ?? session.doc.fps,
          start: a.start,
          end: a.end,
        })) as PoseTrack;
        if (a.saveTrack) await writeFile(path.resolve(session.baseDir, a.saveTrack), JSON.stringify(track));
        const out = await applyPoseTrack(track, a, path.basename(file).replace(/\.[^.]+$/, ""));
        return text({ ...out, trackedFrames: track.frames.length, ...(a.saveTrack ? { savedTrack: a.saveTrack } : {}) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "animate_from_pose_track",
    {
      description:
        "Key the skeleton from a tracked body saved earlier (a .pose.json from animate_from_video's saveTrack or the editor's Animate from video → Save tracking), without the editor. Same options as animate_from_video. Format: {width, height, fps, frames:[{time, points:[[x, y, visibility] | null] × 33]}} with x/y as fractions of the frame (y down), MediaPipe Pose Landmarker point order.",
      inputSchema: {
        path: z.string().describe("The .pose.json file, absolute or relative to the project"),
        ...poseOptions,
      },
    },
    async (a) => {
      try {
        const file = path.resolve(session.baseDir, a.path);
        const track = JSON.parse(await readFile(file, "utf8")) as PoseTrack;
        if (!Array.isArray(track.frames) || !track.width || !track.height) throw new Error("Not a pose track: expected {width, height, fps, frames}");
        return text(await applyPoseTrack(track, a, path.basename(file).replace(/(\.pose)?\.json$/, "")));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- pose tool ----------------
  server.registerTool(
    "pose_bones",
    {
      description:
        "Pose tool (inverse kinematics without a constraint): bend `bone` and up to `chain`-1 of its parents so the bone's tip reaches a target point, given in ARTBOARD pixels (y-down, top-left origin; the same space as render_frame). Without `animation` it changes the setup pose; with `animation` (+ `time`) it sets rotation keys there. The root bone never moves.",
      inputSchema: {
        bone: z.string(),
        x: z.number(),
        y: z.number(),
        chain: z.number().int().min(1).max(32).default(3),
        animation: z.string().optional(),
        time: z.number().min(0).default(0),
      },
    },
    async (a) => {
      try {
        const doc = session.doc;
        const sk = new Skeleton(doc);
        const anim = a.animation ? doc.animations.find((x) => x.name === a.animation || x.id === a.animation) : undefined;
        if (a.animation && !anim) throw new Error(`Animation "${a.animation}" not found`);
        sk.setToSetupPose();
        if (anim) applyAnimation(sk, anim, a.time);
        sk.updateWorldTransform();
        const bone = sk.findBone(a.bone) ?? sk.bones.find((b) => b.data.id === a.bone);
        if (!bone) throw new Error(`Bone "${a.bone}" not found`);
        const [tx, ty] = new OpenBoneInstance(doc).artboardToSkeleton(a.x, a.y);
        const chain = poseChainFrom(bone, a.chain);
        const before = new Map(chain.map((b) => [b, b.rotation]));
        const miss = solvePose({ bones: chain, local: [Math.max(bone.data.length, 0), 0] }, tx, ty);
        const changed = chain.filter((b) => Math.abs(b.rotation - before.get(b)!) > 1e-4);
        session.store.transaction("pose bones", (s) => {
          for (const b of changed) {
            const rotation = Math.round(b.rotation * 100) / 100;
            if (anim) s.apply("setKeys", { animation: anim.id, target: "bone", id: b.data.id, property: "rotation", keys: [{ time: a.time, value: rotation }] });
            else s.apply("updateBone", { bone: b.data.id, rotation });
          }
        });
        await commit();
        return text({ ok: true, bones: changed.map((b) => `${b.data.name} ${Math.round(b.rotation * 10) / 10}°`), reached: miss < 0.5, distanceLeft: Math.round(miss * 10) / 10 });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- bake constraints ----------------
  server.registerTool(
    "bake_constraints",
    {
      description:
        "Bake constraints into keys (\"key constrained\"): play `animation`, sample the bones' local values as they are after IK, transform, path and physics constraints (and sliders), and write them as ordinary bone keys. By default the bones are every bone a constraint moves, and the mixes of those constraints are keyed to 0 over the range so the motion is not applied twice. Use it to freeze physics into editable keys, or to hand off a rig to a runtime without constraints. One undo step.",
      inputSchema: {
        animation: z.string().describe("Animation id or name"),
        bones: z.array(z.string()).optional().describe("Bones (ids or names) to bake; default: every constrained bone"),
        start: z.number().min(0).optional().describe("Range start in seconds (default 0)"),
        end: z.number().min(0).optional().describe("Range end in seconds (default: the animation's length)"),
        fps: z.number().min(1).max(240).default(30).describe("Samples per second"),
        tolerance: z.number().min(0).default(0.01).describe("Drop keys a straight line between their neighbours reproduces within this (degrees/units; scales use 1/100 of it). 0 = a key per sample"),
        disableConstraints: z.boolean().default(true).describe("Key the mixes of the constraints that moved the baked bones to 0 over the range"),
        skin: z.string().optional().describe("Skin to bake with (skin bones/constraints follow it)"),
      },
    },
    async (a) => {
      try {
        const res = bakeConstraints(session.doc, a);
        if (!res.ops.length) return text({ ok: true, bones: [], note: "Nothing to bake: the constrained bones never leave their setup pose" });
        session.store.transaction("bake constraints", (s) => {
          for (const op of res.ops) s.apply("setKeys", op);
        });
        await commit();
        const keys = res.ops.filter((o) => o.target === "bone").reduce((n, o) => n + o.keys.length, 0);
        return text({ ok: true, bones: res.bones, constraintsKeyedOff: res.constraints, samples: res.samples, boneKeys: keys });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- clean-up for captured motion ----------------
  const range = {
    animation: z.string().describe("Animation id or name"),
    start: z.number().min(0).optional().describe("Range start in seconds (default 0)"),
    end: z.number().min(0).optional().describe("Range end in seconds (default: the animation's length)"),
    fps: z.number().min(1).max(240).default(30).describe("Samples per second"),
  };
  const applyOps = async (label: string, ops: { target: string }[]) => {
    session.store.transaction(label, (s) => {
      for (const op of ops) s.apply("setKeys", op);
    });
    await commit();
  };

  server.registerTool(
    "smooth_keys",
    {
      description:
        "Smooth jittery bone keys (e.g. from animate_from_video): resample the bones' number keys at `fps`, blur them with a Gaussian `strength` frames wide, then keep only the keys needed (`tolerance`). The values at both ends of the range stay, so the motion joins the keys around it. One undo step.",
      inputSchema: {
        ...range,
        bones: z.array(z.string()).optional().describe("Bones (ids or names); default: every bone keyed in the animation"),
        strength: z.number().min(0.1).max(30).default(2).describe("Smoothing width in frames: 1 light, 2 medium, 4 strong"),
        tolerance: z.number().min(0).default(0.05).describe("Key reduction after smoothing (degrees/units; scales 1/100 of it)"),
      },
    },
    async (a) => {
      try {
        const res = smoothKeys(session.doc, a);
        if (!res.ops.length) return text({ ok: true, bones: [], note: "Nothing to smooth: no bone has two or more number keys in the range" });
        await applyOps("smooth keys", res.ops);
        return text({ ok: true, bones: res.bones, keys: res.ops.reduce((n, o) => n + o.keys.length, 0) });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "lock_feet",
    {
      description:
        "Stop feet sliding (e.g. after animate_from_video): find the frames where each foot stands (slow, and low in its height range), hold it at one spot there, and ease in and out around each contact. The foot bones get x/y keys in their parent's space, so use the legs' IK targets (the default: every IK target that isn't a hand). Returns the contacts found per foot. One undo step.",
      inputSchema: {
        ...range,
        bones: z.array(z.string()).optional().describe("Foot bones (ids or names), usually the leg IK targets"),
        threshold: z.number().min(0).optional().describe("Planted below this speed (units/second); default a quarter of the foot's average speed"),
        height: z.number().min(0).max(1).default(0.35).describe("Also require the foot in the lowest part of its height range (0..1; 1 = off)"),
        minFrames: z.number().int().min(1).default(3).describe("Shortest contact in frames"),
        blend: z.number().int().min(0).default(3).describe("Frames to ease into and out of a locked spot"),
        tolerance: z.number().min(0).default(0.05).describe("Key reduction (units)"),
        skin: z.string().optional(),
      },
    },
    async (a) => {
      try {
        const res = lockFeet(session.doc, a);
        if (!res.ops.length) return text({ ok: true, bones: [], contacts: res.contacts, note: "No contacts found: try a higher threshold or height" });
        await applyOps("lock feet", res.ops);
        return text({ ok: true, bones: res.bones, contacts: res.contacts });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "find_loop",
    {
      description:
        "Find the stretch of an animation that loops best (e.g. one walk cycle in a video take): the start and end where the whole pose, and how it moves, match most closely. Returns the best range, its score (0 = identical ends) and other candidates. With crop:true the animation is cut to that range (crop_animation) and the loop closed (sync_loop), in one undo step.",
      inputSchema: {
        ...range,
        minLength: z.number().min(0).default(0.4).describe("Shortest loop in seconds"),
        maxLength: z.number().min(0).optional().describe("Longest loop in seconds (default: the whole range)"),
        crop: z.boolean().default(false).describe("Crop the animation to the best loop and key its first pose at the end"),
        skin: z.string().optional(),
      },
    },
    async (a) => {
      try {
        const res = findLoop(session.doc, a);
        if (a.crop) {
          const anim = session.doc.animations.find((x) => x.id === a.animation || x.name === a.animation)!;
          session.store.transaction("crop to loop", (s) => {
            s.apply("cropAnimation", { animation: anim.id, start: res.start, end: res.end });
            s.apply("syncLoop", { animation: anim.id });
          });
          await commit();
        }
        return text({ ok: true, start: res.start, end: res.end, length: Math.round((res.end - res.start) * 1000) / 1000, score: res.score, others: res.others, cropped: a.crop });
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ---------------- stats ----------------
  server.registerTool(
    "get_stats",
    {
      description: "Skeleton statistics like the editor's Stats panel: bones, slots, constraints, visible/total attachments, vertices, weighted vertex transforms, triangles, clipping masks, estimated draw calls, images and image area.",
      inputSchema: { skin: z.string().optional() },
    },
    async (a) => {
      try {
        const d = session.doc;
        const sk = d.skeleton;
        const s = new Skeleton(d);
        if (a.skin) s.setSkin(a.skin);
        s.updateWorldTransform();
        let totalAtt = 0;
        for (const skin of sk.skins) for (const atts of Object.values(skin.attachments)) totalAtt += Object.keys(atts).length;
        let vertices = 0;
        let transforms = 0;
        let triangles = 0;
        let clipping = 0;
        let visible = 0;
        for (const slot of s.slots) {
          const att = s.getAttachment(slot);
          if (!att) continue;
          visible++;
          if (att.type === "clipping") clipping++;
          if (att.type === "mesh") {
            const n = att.vertices.length / 2;
            vertices += n;
            transforms += att.weights ? att.weights.reduce((t, w) => t + w.length, 0) : n;
            triangles += att.triangles.length / 3;
          } else if (att.type === "region" || att.type === "sequence") {
            vertices += 4;
            transforms += 4;
            triangles += 2;
          }
        }
        let calls = 0;
        let last = "";
        for (const it of s.drawList()) {
          const key = `${it.texture?.id ?? it.image?.id ?? "solid"}|${it.blend}|${it.clip ? "clip" : ""}`;
          if (key !== last) calls++;
          last = key;
        }
        return text({
          bones: sk.bones.length,
          slots: sk.slots.length,
          constraints: { ik: sk.ik.length, transform: sk.transform.length, path: sk.path.length, physics: sk.physics.length, sliders: sk.sliders?.length ?? 0 },
          attachments: { visible, total: totalAtt },
          vertices,
          vertexTransforms: transforms,
          triangles,
          clippingMasks: clipping,
          drawCallsEstimate: calls,
          images: d.images.length,
          atlasPages: d.atlas?.pages.length ?? 0,
          imageMegapixels: Math.round((d.images.reduce((t, i) => t + i.width * i.height, 0) / 1e6) * 100) / 100,
          animations: d.animations.length,
          stateMachines: d.stateMachines.length,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
