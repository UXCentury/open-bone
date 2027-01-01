import { type Affine, type Attachment, type BoneData, RAD, localFromWorld, type SnapLine, type SnapTarget, animationDuration, apply as applyM, artboardTargets, invert, pointInPolygon, pointTargets, snapPoint, textureAssets } from "@openbone/core";
import { FX_MS, agentEffects } from "../agent-fx.ts";
import { toggleBackground } from "../background.ts";
import { checkerPattern, fillArtboard } from "../checker.ts";
import { boneLocked, showImages, slotLocked, slotOpacity } from "../visibility.ts";
import { previewAnimation } from "../mute.ts";
import { type Mat, ROTATE_STEP, orientation, resetViewOrientation, rotateView, setPreTransform, setViewFlipped, unorient, viewFlipped, viewRotation, viewTurned } from "../view-orient.ts";
import { type ZLayout, view3d, zDropIndex, zHit, zLayout, zMove, zView } from "../zview.ts";
import { View3D } from "./View3D.tsx";
import { applySequencePreview } from "../sequence-import.ts";
import { type Guide, PIXEL_GRID_MIN_ZOOM, clearGuides, guides, newGuideId, removeGuide, setViewAid, toggleViewAid, upsertGuide, viewAids } from "../guides.ts";
import { CanvasRenderer } from "@openbone/render-canvas";
import { type Bone, type ScriptHost, type Slot, Skeleton, StateMachineInstance, applyAnimation, poseChainFrom, poseEffector, poseGrabPoint, solvePose, trustedFunctionHost } from "@openbone/runtime";
import { createQuickJsHost } from "@openbone/scripting";
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import { imageFor, setImageReadyCallback } from "../images.ts";
import { playCommand, previewAudioStep, stopPreviewAudio } from "../audio.ts";
import { commitBone, commitAttachmentMove } from "../edit.ts";
import { currentDeform, deformInPose, influenceWeights, keyDeform, nudgeDeform, posedVertices } from "../ffd.ts";
import { NumberField } from "./fields.tsx";
import { AutoReachField } from "./MeshTools.tsx";
import { blendColor, boneColor, css, drawPie, fillGradientTriangle, heatRgb, setWeightView, weightView } from "../weight-view.ts";
import { type PartOp, type PartState, dragAmount, partOrigin, partProps, scalable } from "../part-transform.ts";
import { askForm } from "../dialogs.tsx";
import { drawPenOverlay, penAltHit, penDown, penMove, penPreview, penUp, usePen } from "../tools/pen.ts";
import { PenPanel } from "../tools/PenPanel.tsx";
import { isTypingTarget, kbd, shortcuts, tip } from "../shortcuts/index.ts";
import {
  type MeshTarget,
  type WeightTable,
  addVertex,
  addVertices,
  buildGeometry,
  mirrorLine,
  mirrorSelectedVertices,
  reflect,
  remeshShape,
  setMeshWarpSource,
  transformSelected,
  type MeshShape,
  commitWeights,
  deleteSelectedVertices,
  meshTarget,
  movedWorld,
  moveVertices,
  nudgeSelected,
  paintDab,
  falloff,
  BRUSH_SHAPES,
  setupVertices,
  weightTable,
  autoWeightsFor,
  averageWeights,
  pruneWeights,
  setBoneWeight,
  smoothWeights,
} from "../mesh-edit.ts";
import { otherMeshTargets } from "../multi-mesh.ts";
import {
  activeSkin,
  activeSkinId,
  compensate,
  currentAnimation,
  currentStateMachine,
  mode,
  playing,
  rev,
  running,
  selectedBoneId,
  selection,
  setSelection,
  setTime,
  showBones,
  showMesh,
  store,
  time,
  tool,
  poseChain,
  setPoseChain,
  transaction,
  apply,
  ownerSkinArg,
  fileName,
  pickBones,
  selectedBoneIds,
  pickParts,
  type Tool,
  grabTarget,
  setRunning,
  toast,
  doc,
  setMode,
  setPlaying,
  meshSel,
  setMeshSel,
  weightBone,
  lockedBones,
  setLockedBones,
  toggleLockedBone,
  setWeightBone,
  brushRadius,
  setBrushRadius,
  brushStrength,
  setBrushStrength,
  brushMode,
  setBrushMode,
  brushShape,
  setBrushShape,
  softStrength,
  setSoftStrength,
  softShape,
  setSoftShape,
  type BrushShape,
  weightMode,
  setWeightMode,
  softSelect,
  setSoftSelect,
  multiBones,
  multiSlots,
  selectedSlotIds,
  setMultiSlots,
  toggleInSelection,
  setMultiBones,
  softRadius,
  setSoftRadius,
  onionSkin,
  setOnionSkin,
  onionCount,
  setOnionCount,
  onionStep,
  setOnionStep,
  onionFrom,
  setOnionFrom,
  onionAt,
  setOnionAt,
  motionPaths,
  setMotionPaths,
} from "../state.ts";
import { Icon, type IconName } from "../icons.tsx";

export const [smInstance, setSmInstance] = createSignal<StateMachineInstance | null>(null);
/** For the Outline panel: the main view (artboard px → screen: x + ax·zoom) and a way to centre it on a point. */
/**
 * The outline the editor selects, picks and highlights a part by: the shape that is drawn (a mesh's hull, an image's
 * rectangle, a shape, text), not a click area (bounding box) on the same slot, which is for listeners in Play mode.
 * A slot that only shows a click area (or a clipping mask) uses that.
 */
function partShape(sk_: Skeleton, slot: Slot): Float32Array | null {
  const att = sk_.getAttachment(slot);
  if (att?.type === "mesh") return sk_.attachmentWorldVertices(slot, att).slice(0, att.hull * 2);
  if (att?.type === "boundingBox") return sk_.boundingOutline(slot, att);
  if (att && (att.type === "region" || att.type === "sequence" || att.type === "shape" || att.type === "text" || att.type === "clipping"))
    return sk_.attachmentWorldVertices(slot, att);
  return sk_.hitPolygon(slot);
}

/** What the current tool does and what its modifier keys change, for the viewport's status line. */
function toolHint(): string {
  const what = grabTarget() === "part" && mode() === "setup" ? "a part" : "a bone or part";
  switch (tool()) {
    case "select":
    case "rotate":
      return `drag ${what}: rotate · Shift while dragging: 15° steps · Shift-click: add to selection`;
    case "translate":
      return `drag ${what}: move · Shift-click: add to selection · drag empty space: box select`;
    case "scale":
      return `drag ${what}: scale · Shift while dragging: 10% steps`;
    case "pose":
      return "drag a bone: bend the chain · Shift: only that bone";
    case "bone":
      return "drag from a bone: new child bone";
    case "mesh":
      return mode() === "animate"
        ? "drag vertices: key a deform · Shift-click: add to selection · drag empty space: lasso (Shift adds, Ctrl/⌘ removes) · Delete: reset the selected"
        : "click: select vertex · drag: move · drag empty space: lasso (Shift adds, Ctrl/⌘ removes) · Ctrl/⌘-click: add a vertex · Delete: remove";
    case "weights":
      return "drag: paint weights · Shift-click a bone: paint that bone";
    case "pen":
      return "click: add a knot · drag: pull handles · click the first knot: close · Enter: finish";
    default:
      return `wheel: zoom · alt/right-drag: pan · ${kbd("view.fit")}: fit`;
  }
}

/** Crosshair with a plus badge (hotspot at the crosshair's centre), for "click adds a point". Falls back to `copy`. */
const ADD_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><g stroke="#000" stroke-width="3" stroke-linecap="round"><path d="M8 1v14M1 8h14"/><path d="M18 13v8M14 17h8"/></g><g stroke="#fff" stroke-width="1.4" stroke-linecap="round"><path d="M8 1v14M1 8h14"/><path d="M18 13v8M14 17h8"/></g></svg>',
)}") 8 8, copy`;

export const viewportApi: {
  info: (() => { x: number; y: number; zoom: number; w: number; h: number }) | null;
  centerOn: ((ax: number, ay: number) => void) | null;
  /** The skeleton the viewport has posed this frame (the 3D view draws it in depth). */
  skeleton: (() => Skeleton | null) | null;
} = { info: null, centerOn: null, skeleton: null };
export const [eventLog, setEventLog] = createSignal<{ icon?: IconName; text: string }[]>([]);
let quickjs: ScriptHost | null = null;
createQuickJsHost({ timeoutMs: 30 })
  .then((h) => (quickjs = h))
  .catch(() => (quickjs = trustedFunctionHost));
/** The editor's script host (QuickJS once loaded), shared by the viewport and the Preview panel. */
export const editorScriptHost = (): ScriptHost => quickjs ?? trustedFunctionHost;

type Drag =
  | { kind: "pan"; sx: number; sy: number; vx: number; vy: number }
  | {
      kind: "bone";
      op: "rotate" | "translate" | "scale";
      bone: Bone;
      start: [number, number];
      startWorld: [number, number];
      base: Partial<BoneData>;
      cur: Partial<BoneData>;
      axis?: "x" | "y";
      uniform?: boolean;
      group?: { bone: Bone; base: Partial<BoneData>; cur: Partial<BoneData> }[];
      /** Compensate: child bones that keep their world transform while their parent moves. */
      comp?: { bone: Bone; world: Affine; base: Partial<BoneData>; cur: Partial<BoneData> }[];
    }
  /** Box selection in screen px. */
  | { kind: "marquee"; start: [number, number]; end: [number, number]; mode: "replace" | "add" | "remove" }
  | { kind: "guide"; guide: Guide; isNew: boolean }
  /** Pose tool: the chain bends so the grabbed point follows the pointer; rotations previewed until release. */
  | { kind: "pose"; chain: Bone[]; local: [number, number]; base: Map<Bone, number>; cur: Map<Bone, number>; target: [number, number] }
  | {
      kind: "attachment";
      slotId: string;
      name: string;
      start: [number, number];
      base: [number, number];
      cur: [number, number];
      inv: ReturnType<typeof invert>;
      preview: Skeleton | null;
      startWorld: [number, number];
      /** Other selected parts moving along (multi-selection). */
      others: { slotId: string; name: string; base: [number, number]; cur: [number, number]; inv: ReturnType<typeof invert> }[];
    }
  /** Rotate / Scale tool on parts (Setup mode): the attachments turn or grow around the grabbed part's origin. */
  | { kind: "part"; op: PartOp; parts: PartState[]; pivot: [number, number]; start: [number, number]; amount: number; preview: Skeleton | null }
  | { kind: "create"; parent: Bone | null; start: [number, number]; end: [number, number] }
  | {
      kind: "vertex";
      t: MeshTarget;
      start: [number, number];
      anchor: number;
      base: Map<number, [number, number]>;
      moved: Map<number, [number, number]>;
      preview: Skeleton | null;
      soft?: Map<number, { base: [number, number]; f: number }>;
      /** Animate mode (free-form deformation): the drag keys deform offsets instead of changing the mesh. */
      ffd?: { base: number[]; offsets: number[] | null };
    }
  /** Mesh tool lasso (screen px): a freehand loop that selects the vertices inside it; `click` runs when it was only a click. */
  | { kind: "lasso"; t: MeshTarget; pts: [number, number][]; mode: "replace" | "add" | "remove"; click: () => void }
  | {
      kind: "paint";
      t: MeshTarget;
      table: WeightTable;
      world: number[];
      changed: Set<number>;
      /** The other selected meshes, painted by the same strokes. */
      others: { t: MeshTarget; table: WeightTable; world: number[]; changed: Set<number> }[];
      last: [number, number];
      carry: number;
    };

/** Mesh tool: when on, moving existing vertices keeps their uvs (the image stretches). */
export const [meshWarp, setMeshWarp] = createSignal(false);
setMeshWarpSource(meshWarp);
/** Mesh tool: Ctrl/⌘-click also adds the vertex mirrored across the middle of the image ("x": left ↔ right). */
export const [meshMirrorAdd, setMeshMirrorAdd] = createSignal<"" | "x" | "y">("");
const [hoverVertex, setHoverVertex] = createSignal(-1);

/** Weight colour: blue (0) → green → red (1). */
const heat = (w: number, a = 1) => `hsla(${Math.round((1 - Math.min(1, Math.max(0, w))) * 240)}, 90%, 52%, ${a})`;
const identity = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Ruler thickness in CSS px. */
const RULER = 18;
const SNAP_COLORS: Record<string, string> = { guide: "#22d3ee", center: "#ff4fa3", origin: "#ff4fa3", edge: "#ff4fa3", grid: "#8b9dff", point: "#ff4fa3" };

export function Viewport() {
  let canvas!: HTMLCanvasElement;
  let wrap!: HTMLDivElement;
  const view = { x: 0, y: 0, zoom: 1 };
  /** Upright view → screen (CSS px) while the view is rotated or flipped, else null. Set each frame. */
  let turnedView: Mat | null = null;
  viewportApi.info = () => ({ ...view, w: wrap?.clientWidth ?? 0, h: wrap?.clientHeight ?? 0 });
  viewportApi.skeleton = () => sk;
  viewportApi.centerOn = (ax, ay) => {
    view.x = (wrap?.clientWidth ?? 0) / 2 - ax * view.zoom;
    view.y = (wrap?.clientHeight ?? 0) / 2 - ay * view.zoom;
  };
  let fitted = false;
  // The camera (pan and zoom) is remembered per file and comes back when it is opened again.
  const camKey = () => `openbone.camera:${fileName()}`;
  let savedCam = "";
  function restoreCamera(): boolean {
    try {
      const v = JSON.parse(localStorage.getItem(camKey()) ?? "null") as { x: number; y: number; zoom: number } | null;
      if (!v || ![v.x, v.y, v.zoom].every(Number.isFinite) || v.zoom <= 0) return false;
      Object.assign(view, v);
      savedCam = JSON.stringify(v);
      return true;
    } catch {
      return false;
    }
  }
  let camTick = 0;
  function saveCamera() {
    if (!fitted || ++camTick % 30) return; // about twice a second is plenty
    const now = JSON.stringify({ x: Math.round(view.x), y: Math.round(view.y), zoom: Math.round(view.zoom * 1000) / 1000 });
    if (now === savedCam) return;
    savedCam = now;
    try {
      localStorage.setItem(camKey(), now);
    } catch {
      /* not remembered */
    }
  }
  let drag: Drag | null = null;
  // Z view: the last layout drawn (for hit testing), a part being dragged to a new column, and the view to restore.
  let zl: ZLayout | null = null;
  let zdrag: { from: number; startX: number; x: number; y: number } | null = null;
  let zFitPending = false;
  let zSavedView: { x: number; y: number; zoom: number } | null = null;
  let sk: Skeleton | null = null;
  let skRev = -1;
  let raf = 0;
  let last = performance.now();
  let previewWasPlaying = false;
  let hoverInfo = "";
  /** Offscreen layer for the Weights tool's colour overlay. */
  let overlayLayer: HTMLCanvasElement | null = null;
  /** A Shift-press on something already selected: it leaves the selection only if the pointer comes up without a drag. */
  let deferredToggle: { kind: "bone" | "slot"; id: string; at: [number, number] } | null = null;
  /** What a click under the pointer would grab (the hover preview): a part, a bone, or a part whose bone moves. */
  let hoverPick: { slot: string | null; bone: string | null; label: string } | null = null;
  let hoverPt: [number, number] | null = null;
  let snapLines: SnapLine[] = [];
  const [aidsOpen, setAidsOpen] = createSignal(false);
  const [cursorHint, setCursorHint] = createSignal<string | null>(null);
  /** Ctrl/⌘ held: with the Mesh tool, a click adds a vertex, so the cursor shows a plus. */
  const [addKey, setAddKey] = createSignal(false);
  /** Mesh tool cursors: a plus to add a vertex (Ctrl/⌘ away from the existing ones), a move cursor over a vertex. */
  const meshCursor = (): string | null => {
    if (tool() !== "mesh" || mode() !== "setup" || running() || !meshTarget() || meshTarget()!.att.linked) return null;
    if (hoverVertex() !== -1) return "move";
    return addKey() ? ADD_CURSOR : null;
  };
  let ghost: Skeleton | null = null;
  let ghostRev = -1;
  let ghostCanvas: HTMLCanvasElement | null = null;
  let wtCache: { rev: number; tables: Map<string, WeightTable> } | null = null;
  // The Mesh tool also works in Animate mode, where dragging vertices keys a deform (FFD); weights are setup-only.
  const meshToolOn = () => !running() && (tool() === "mesh" || (tool() === "weights" && mode() === "setup"));
  /** Vertex positions the Mesh tool works with: posed with the current deform when animating, setup otherwise. */
  const meshVerts = (t: MeshTarget) => (mode() === "animate" && sk ? posedVertices(sk, t) : setupVertices(t));
  // Pen tool (paths, bounding boxes): logic in ../tools/pen.ts.
  usePen({
    sk: () => ensureSkeleton(),
    zoom: () => view.zoom,
    snap: (x, y, e, extra) => snap(x, y, e, () => snapTargets(new Set(), extra)),
    clearSnap: () => (snapLines = []),
    repose: (p) => pose(p, 0),
    pointer: () => hoverPt,
  });

  const toSkeleton = (mx: number, my: number): [number, number] => {
    const d = store.doc;
    const ax = (mx - view.x) / view.zoom;
    const ay = (my - view.y) / view.zoom;
    return [ax - d.originX, d.originY - ay];
  };

  const fit = () => {
    const d = store.doc;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    view.zoom = Math.min(w / (d.width + 80), h / (d.height + 80), 2);
    view.x = (w - d.width * view.zoom) / 2;
    view.y = (h - d.height * view.zoom) / 2;
  };

  createEffect(
    on(zView, (on_) => {
      if (on_) {
        zSavedView = { ...view };
        zFitPending = true;
      } else if (zSavedView) {
        Object.assign(view, zSavedView);
        zSavedView = null;
        zdrag = null;
      }
    }, { defer: true }),
  );

  /** Fit the Z view's columns (plus room for their labels) into the viewport. */
  function fitZ(L: ZLayout) {
    const d = store.doc;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const label = 70;
    const W = L.maxX - L.minX + 60;
    const H = L.maxY - L.minY + 60;
    view.zoom = Math.min(w / W, (h - label) / H, 2);
    const cx = (L.minX + L.maxX) / 2;
    const cy = (L.minY + L.maxY) / 2;
    view.x = w / 2 - (cx + d.originX) * view.zoom;
    view.y = (h - label) / 2 - (d.originY - cy) * view.zoom;
  }

  function ensureSkeleton() {
    if (skRev !== rev() || !sk) {
      sk = new Skeleton(store.doc);
      skRev = rev();
      if (running()) startStateMachine();
    }
    // Cheap lookup, so the viewport follows the active skin without rebuilding the skeleton.
    sk.setSkin(activeSkinId());
    return sk;
  }

  function startStateMachine() {
    const data = currentStateMachine();
    smInstance()?.dispose();
    if (!data || !sk) return setSmInstance(null);
    const inst = new StateMachineInstance(sk, data, { scriptHost: editorScriptHost() });
    const logLine = (text: string, icon?: IconName) => setEventLog((l) => [{ text, icon }, ...l].slice(0, 60));
    inst.on("event", (e) => logLine(`${e.name}${e.string ? ` "${e.string}"` : ""}`, "event"));
    inst.on("stateChange", (e) => logLine(`→ [${e.layer}] ${e.from ?? "∅"} → ${e.to}`));
    inst.on("log", (a) => logLine(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "), "script"));
    inst.on("error", (e) => logLine(e.message, "error"));
    inst.on("audio", (c) => {
      playCommand(c);
      if (c.type === "play") logLine(`${store.doc.audio?.sounds.find((s) => s.id === c.sound)?.name ?? c.sound}${c.loop ? " (loop)" : ""} (${c.source})`, "speaker");
      else if (c.type === "stop") logLine(`stop ${c.id}${c.fade ? ` (fade ${c.fade}s)` : ""}`, "muted");
    });
    setSmInstance(inst);
  }

  const inputDefault = (name: string) => currentStateMachine()?.inputs.find((i) => i.name === name)?.default;

  function pose(sk: Skeleton, dt: number) {
    const sm = smInstance();
    if (running() && sm) {
      sk.particleClock = "realtime";
      sm.advance(dt);
    } else {
      // Outside Run, text templates show the current state machine's input defaults.
      sk.textValues = inputDefault;
      const anim = currentAnimation();
      if (mode() === "animate" && anim) {
        if (playing()) {
          const d = animationDuration(anim) || 1;
          const t0 = time();
          previewAudioStep(anim, previewWasPlaying ? t0 : t0 - 1e-6, t0 + dt, dt);
          previewWasPlaying = true;
          setTime((t) => (t + dt) % d);
        } else if (previewWasPlaying) {
          previewWasPlaying = false;
          stopPreviewAudio();
        }
        // Particles replay from time 0, so scrubbing shows exactly what an export renders at this time.
        sk.seekParticles(time(), (t) => {
          sk.setToSetupPose();
          applyAnimation(sk, previewAnimation(anim), t);
          sk.updateWorldTransform();
        });
        sk.setToSetupPose();
        applyAnimation(sk, previewAnimation(anim), time());
      } else {
        if (previewWasPlaying) {
          previewWasPlaying = false;
          stopPreviewAudio();
        }
        // Setup mode: emitters run live.
        sk.particleClock = "realtime";
        sk.setToSetupPose();
      }
      if (drag?.kind === "bone") {
        Object.assign(drag.bone, drag.cur);
        for (const g of drag.group ?? []) Object.assign(g.bone, g.cur);
        if (drag.comp?.length) {
          // Solve the children against their parents' new world transforms, so they stay put on screen.
          sk.updateWorldTransform();
          for (const c of drag.comp) {
            const b = c.bone;
            const l = localFromWorld(b.parent!.world, c.world, b.inherit, { x: b.x, y: b.y, rotation: b.rotation, scaleX: b.scaleX, scaleY: b.scaleY, shearX: b.shearX, shearY: b.shearY });
            const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
            c.cur = { x: round2(l.x), y: round2(l.y), rotation: round2(l.rotation), scaleX: r4(l.scaleX), scaleY: r4(l.scaleY), shearY: round2(l.shearY) };
            Object.assign(b, c.cur);
          }
        }
      }
      if (drag?.kind === "pose") for (const [b, r] of drag.cur) b.rotation = r;
      sk.update(dt);
      // Nested skeletons follow the timeline in Animate mode (scrubbing shows them where an export would) and hold
      // their setup pose in Setup mode; while one of their own animations is open, it alone poses them.
      const nested = store.doc.skeleton.nested;
      if (nested?.length) {
        const open = mode() === "animate" ? anim : null;
        nested.forEach((n, i) => {
          sk.nestedAnimations[i] = open && !n.animations.includes(open.id) ? n.animation : null;
          sk.nestedClocks[i] = n.offset + time() * n.speed;
        });
      }
      sk.updateWorldTransform();
    }
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const dpr = window.devicePixelRatio || 1;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      if (!fitted && w > 0) {
        if (!restoreCamera()) fit();
        fitted = true;
      }
    }
    saveCamera();
    const d = store.doc;
    const s = ensureSkeleton();
    pose(s, dt);
    applySequencePreview(s);
    const ctx = canvas.getContext("2d")!;
    // View rotation / flip: off for the stage fill and the order and 3D views.
    setPreTransform(ctx, null);
    const turned = viewTurned() && !view3d() && !(zView() && !running());
    turnedView = turned ? orientation(w / 2, h / 2) : null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Stage: a dark checkerboard (transparent = nothing drawn there), or plain.
    ctx.fillStyle = viewAids().checker ? checkerPattern(ctx, "#202329", "#1a1d22", 12 * dpr) : "#1b1e24";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // The 3D view draws on its own canvas on top; the viewport keeps posing the skeleton it shows.
    if (view3d()) return;
    if (zView() && !running()) {
      drawZView(ctx, dpr, s, w, h);
      return;
    }
    if (turnedView) {
      const m = turnedView;
      setPreTransform(ctx, [m[0], m[1], m[2], m[3], m[4] * dpr, m[5] * dpr]);
    }
    // artboard: its background colour, or a light checkerboard when the background is transparent
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // With images hidden (H), a dark neutral artboard keeps the bones readable whatever the document's background.
    fillArtboard(ctx, showImages() ? d.background : "#1d2129", view.x, view.y, d.width * view.zoom, d.height * view.zoom);
    ctx.strokeStyle = "#3a3f4b";
    ctx.strokeRect(view.x, view.y, d.width * view.zoom, d.height * view.zoom);
    const resolveImage = (id: string) => {
      // Packed images are drawn from their atlas page (resolved by page id).
      const a = textureAssets(d).find((i) => i.id === id);
      return a ? imageFor(a) : null;
    };
    const r = new CanvasRenderer(ctx, resolveImage);
    const v = { x: view.x * dpr, y: view.y * dpr, zoom: view.zoom * dpr };
    if (onionSkin() && mode() === "animate" && !running()) drawOnionSkins(ctx, v, resolveImage);
    // FFD preview: the dragged deform replaces the animated one on the posed skeleton until the key is written.
    if (drag?.kind === "vertex" && drag.ffd?.offsets) {
      const posed = s.slotById_(drag.t.slotId);
      (influenceWeights(drag.t) ? posed?.deformInfluences : posed?.deform)?.set(drag.t.name, drag.ffd.offsets);
    }
    const shown = (drag?.kind === "vertex" || drag?.kind === "attachment" || drag?.kind === "part") && drag.preview ? drag.preview : (penPreview() ?? s);
    r.render(shown, {
      view: v,
      clear: false,
      bones: showBones() && !running(),
      boundingBoxes: showBones(),
      paths: false, // drawn by the Pen overlay (colour, selection, hidden slots)
      wireframe: showMesh(),
      // In Part mode a selected part is highlighted on its own: its bone isn't drawn as selected (the bone won't move).
      selectedBone: grabTarget() === "part" && mode() === "setup" && selection()?.kind === "slot" ? null : selectedBoneId(),
      slotAlpha: slotOpacity,
      // Grid and origin lines go over the art (they are for lining parts up) but under the bones and handles.
      beforeOverlays: () => {
        // A turned view shows past the upright area's corners: draw the lines over a square that covers them.
        const pad = turnedView ? Math.ceil(Math.hypot(w, h) / 2 - Math.min(w, h) / 2) : 0;
        ctx.setTransform(dpr, 0, 0, dpr, -pad * dpr, -pad * dpr);
        view.x += pad;
        view.y += pad;
        try {
          if (viewAids().grid) drawGrid(ctx, w + 2 * pad, h + 2 * pad);
          if (viewAids().pixelGrid && view.zoom >= PIXEL_GRID_MIN_ZOOM) drawPixelGrid(ctx, w + 2 * pad, h + 2 * pad);
          if (viewAids().origin) drawOriginLines(ctx, w + 2 * pad, h + 2 * pad, d.background);
        } finally {
          view.x -= pad;
          view.y -= pad;
        }
      },
    });
    // selection outline
    const sel = selection();
    for (const id of sel?.kind === "slot" && !running() && !meshToolOn() && tool() !== "pen" ? selectedSlotIds() : []) {
      const slot = shown.slotById_(id);
      const poly = slot && partShape(shown, slot);
      if (poly) {
        ctx.setTransform(v.zoom, 0, 0, -v.zoom, v.x + d.originX * v.zoom, v.y + d.originY * v.zoom);
        ctx.beginPath();
        for (let i = 0; i < poly.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, poly[i], poly[i + 1]);
        ctx.closePath();
        ctx.strokeStyle = "#ffcc00";
        ctx.lineWidth = 2 / v.zoom;
        ctx.stroke();
      }
    }
    if (motionPaths() && mode() === "animate" && !running()) drawMotionPaths(ctx, v, dpr);
    if (meshToolOn()) drawMeshOverlay(ctx, v, shown);
    if (!running()) {
      ctx.setTransform(v.zoom, 0, 0, -v.zoom, v.x + d.originX * v.zoom, v.y + d.originY * v.zoom);
      drawPenOverlay(ctx, v.zoom, shown);
    }
    if (hoverPick && !drag) drawHoverPick(ctx, v, shown, hoverPick);
    const gz = gizmoBone(shown);
    if (gz) drawGizmo(ctx, dpr, gz);
    // The drag preview, so the gizmo follows the part while it turns.
    const pg = gizmoPart(shown);
    if (pg) drawPartGizmo(ctx, dpr, pg);
    if (drag?.kind === "pose") drawPoseTarget(ctx, dpr, drag);
    drawMultiSelection(ctx, dpr, shown);
    drawAgentFx(ctx, dpr, shown);
    if (drag?.kind === "create") {
      ctx.setTransform(v.zoom, 0, 0, -v.zoom, v.x + d.originX * v.zoom, v.y + d.originY * v.zoom);
      ctx.beginPath();
      ctx.moveTo(...drag.start);
      ctx.lineTo(...drag.end);
      ctx.strokeStyle = "#ffcc00";
      ctx.lineWidth = 3 / v.zoom;
      ctx.stroke();
    }
    drawGuidesAndSnaps(ctx, w, h, dpr);
    // Rulers measure the upright axes: hidden while the view is turned.
    if (viewAids().rulers && !turnedView) drawRulers(ctx, w, h, dpr);
    setPreTransform(ctx, null);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (turnedView) {
      const label = [viewRotation() ? `View rotated ${viewRotation()}°` : "", viewFlipped() ? "flipped" : ""].filter(Boolean).join(", ");
      ctx.font = `${11 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = "#e0b050";
      ctx.textAlign = "right";
      ctx.fillText(`${label}  (\\ resets)`, canvas.width - 10 * dpr, 18 * dpr);
      ctx.textAlign = "left";
    }
    if (hoverInfo) {
      ctx.font = `${11 * dpr}px ui-monospace, monospace`;
      ctx.fillStyle = "#9aa3b2";
      ctx.fillText(hoverInfo, 8 * dpr, canvas.height - 8 * dpr);
    }
  }

  /**
   * What an MCP agent just changed (agent-fx.ts): bones glow along their length with a ripple at the joint, parts glow
   * around their outline, and the op's name floats up from the spot. Screen space, so it reads at any zoom.
   */
  function drawAgentFx(ctx: CanvasRenderingContext2D, dpr: number, sk_: Skeleton) {
    const now = performance.now();
    const list = agentEffects(now);
    if (!list.length) return;
    const GLOW = "94,234,212"; // teal: not the yellow of your own selection
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const labels: { x: number; y: number; text: string; t: number }[] = [];
    for (const f of list) {
      const t = Math.min(1, (now - f.start) / FX_MS);
      const fade = 1 - t * t; // holds, then falls off
      let at: [number, number] | null = null;
      if (f.kind === "bone") {
        const b = sk_.boneById_(f.id);
        if (!b || !b.active) continue;
        const ox = skToScreenX(b.world.x);
        const oy = skToScreenY(b.world.y);
        const [ex, ey] = applyM(b.world, Math.max(b.data.length, 0.001), 0);
        const tx = skToScreenX(ex);
        const ty = skToScreenY(ey);
        ctx.shadowColor = `rgba(${GLOW},${0.9 * fade})`;
        ctx.shadowBlur = 16;
        ctx.strokeStyle = `rgba(${GLOW},${0.85 * fade})`;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
        // Ripple: a ring that grows from the joint and thins out.
        ctx.shadowBlur = 0;
        const ease = 1 - (1 - t) ** 3;
        ctx.strokeStyle = `rgba(${GLOW},${0.9 * (1 - t)})`;
        ctx.lineWidth = 2.5 * (1 - t) + 0.5;
        ctx.beginPath();
        ctx.arc(ox, oy, 5 + 28 * ease, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = `rgba(${GLOW},${fade})`;
        ctx.beginPath();
        ctx.arc(ox, oy, 3.5, 0, Math.PI * 2);
        ctx.fill();
        at = [ox, oy];
      } else {
        const slot = sk_.slotById_(f.id);
        const poly = slot && slot.bone.active ? partShape(sk_, slot) : null;
        if (!poly || poly.length < 6) continue;
        ctx.beginPath();
        let top = Infinity;
        let cx = 0;
        for (let i = 0; i < poly.length; i += 2) {
          const x = skToScreenX(poly[i]);
          const y = skToScreenY(poly[i + 1]);
          (i ? ctx.lineTo : ctx.moveTo).call(ctx, x, y);
          if (y < top) top = y;
          cx += x;
        }
        ctx.closePath();
        ctx.fillStyle = `rgba(${GLOW},${0.12 * fade})`;
        ctx.fill();
        ctx.shadowColor = `rgba(${GLOW},${0.9 * fade})`;
        ctx.shadowBlur = 14;
        ctx.strokeStyle = `rgba(${GLOW},${0.9 * fade})`;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.shadowBlur = 0;
        at = [cx / (poly.length / 2), top];
      }
      if (f.label && at) labels.push({ x: at[0], y: at[1], text: f.label, t });
    }
    // Labels last, over every glow: a tag that drifts up and fades. Newest on top; ones that would overlap stack upward.
    ctx.font = "600 11px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    const placed: { x0: number; x1: number; y: number }[] = [];
    for (const l of labels.reverse().slice(0, 3)) {
      const a = l.t < 0.75 ? 1 : 1 - (l.t - 0.75) / 0.25;
      const text = `◆ ${l.text}`;
      const w = ctx.measureText(text).width + 14;
      const x = Math.round(l.x - w / 2);
      let y = Math.round(l.y - 18 - 22 * l.t);
      for (let moved = true; moved; ) {
        moved = false;
        for (const p of placed)
          if (x < p.x1 && x + w > p.x0 && Math.abs(y - p.y) < 22) {
            y = p.y - 22;
            moved = true;
          }
      }
      placed.push({ x0: x, x1: x + w, y });
      ctx.globalAlpha = a;
      ctx.fillStyle = "rgba(10,40,38,0.92)";
      ctx.strokeStyle = `rgba(${GLOW},0.9)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y - 10, w, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = `rgb(${GLOW})`;
      ctx.fillText(text, x + 7, y + 0.5);
    }
    ctx.restore();
  }

  // ---- Z view: draw order as left-to-right depth (see zview.ts) ----
  function drawZView(ctx: CanvasRenderingContext2D, dpr: number, s: Skeleton, w: number, h: number) {
    const d = store.doc;
    const L = zLayout(s, d.width);
    zl = L;
    if (zFitPending && w > 0) {
      fitZ(L);
      zFitPending = false;
    }
    const v = { x: view.x * dpr, y: view.y * dpr, zoom: view.zoom * dpr };
    const sx = (x: number) => (view.x + (x + d.originX) * view.zoom) * dpr;
    const sy = (y: number) => (view.y + (d.originY - y) * view.zoom) * dpr;
    const resolveImage = (id: string) => {
      const a = textureAssets(d).find((i) => i.id === id);
      return a ? imageFor(a) : null;
    };
    const r = new CanvasRenderer(ctx, resolveImage);
    const top = L.maxY + 20;
    const bottom = L.minY - 14;
    // Column guides, and "back" / "front" at the ends.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineWidth = dpr;
    for (const c of L.columns) {
      ctx.strokeStyle = "rgba(154,163,178,0.18)";
      ctx.beginPath();
      ctx.moveTo(Math.round(sx(c.x)) + 0.5, sy(top));
      ctx.lineTo(Math.round(sx(c.x)) + 0.5, sy(bottom));
      ctx.stroke();
    }
    ctx.font = `600 ${12 * dpr}px system-ui, sans-serif`;
    ctx.fillStyle = "#9aa3b2";
    ctx.textBaseline = "bottom";
    if (L.columns.length) {
      ctx.textAlign = "left";
      ctx.fillText("◀ back", sx(L.minX), sy(top) - 4 * dpr);
      ctx.textAlign = "right";
      ctx.fillText("front ▶", sx(L.maxX), sy(top) - 4 * dpr);
    }
    void h;
    // Each part on its own, shifted into its column (the dragged one follows the pointer instead).
    const sel = selection();
    L.columns.forEach((c, i) => {
      const dragging = zdrag?.from === i;
      const dx = dragging ? c.dx + (zdrag!.x - zdrag!.startX) : c.dx;
      ctx.save();
      if (dragging) ctx.globalAlpha = 0.85;
      r.render(s, {
        view: { x: v.x + dx * v.zoom, y: v.y, zoom: v.zoom },
        clear: false,
        bones: false,
        boundingBoxes: false,
        wireframe: false,
        slotAlpha: (id) => (id === c.slot.data.id ? 1 : 0),
      });
      ctx.restore();
      if (sel?.kind === "slot" && sel.id === c.slot.data.id) {
        // Selected part: a box around what it draws.
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.strokeStyle = "#ffcc00";
        ctx.lineWidth = 2 * dpr;
        const x0 = sx(c.minX + dx) - 3 * dpr;
        const y0 = sy(c.maxY) - 3 * dpr;
        ctx.strokeRect(x0, y0, sx(c.maxX + dx) - x0 + 3 * dpr, sy(c.minY) - y0 + 3 * dpr);
      }
    });
    // Labels under each column: its place in the draw order and its slot name (slanted so long names fit).
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    L.columns.forEach((c, i) => {
      const x = sx(c.x);
      const y = sy(bottom) + 4 * dpr;
      const selected = sel?.kind === "slot" && sel.id === c.slot.data.id;
      ctx.fillStyle = selected ? "#ffcc00" : "#c8ceda";
      ctx.font = `600 ${11 * dpr}px ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(String(c.docIndex + 1), x, y);
      ctx.save();
      ctx.translate(x, y + 16 * dpr);
      ctx.rotate(Math.PI / 5);
      ctx.textAlign = "left";
      ctx.font = `${11 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = selected ? "#ffcc00" : "#9aa3b2";
      ctx.fillText(c.slot.data.name, 0, 0);
      ctx.restore();
      void i;
    });
    // Where a dragged part would land.
    if (zdrag) {
      const to = zDropIndex(L, L.columns[zdrag.from].x + (zdrag.x - zdrag.startX));
      const x = sx(L.columns[to].x);
      ctx.strokeStyle = "#ffcc00";
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(x, sy(top));
      ctx.lineTo(x, sy(bottom));
      ctx.stroke();
    }
    ctx.font = `${11 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "#9aa3b2";
    const note = L.skipped.length ? ` · ${L.skipped.length} background layer${L.skipped.length > 1 ? "s" : ""} not shown` : "";
    ctx.fillText(`Order view (Z to leave): draw order, back to front. Drag a part left or right to move it.${note}`, 10 * dpr, canvas.height - 8 * dpr);
  }

  // ---- origin lines, axis gizmo ----
  /** Thin lines through the skeleton origin, like Spine's world axes. */
  function drawOriginLines(ctx: CanvasRenderingContext2D, w: number, h: number, background: string | null) {
    const ox = Math.round(skToScreenX(0)) + 0.5;
    const oy = Math.round(skToScreenY(0)) + 0.5;
    ctx.save();
    ctx.lineWidth = 1;
    // Readable on light artboards and on the dark stage.
    ctx.strokeStyle = background && luminance(background) > 0.6 ? "#0000002e" : "#ffffff30";
    ctx.beginPath();
    ctx.moveTo(ox, 0);
    ctx.lineTo(ox, h);
    ctx.moveTo(0, oy);
    ctx.lineTo(w, oy);
    ctx.stroke();
    ctx.restore();
  }
  function luminance(hex: string): number {
    const h = hex.replace("#", "");
    const n = (i: number) => parseInt(h.length < 6 ? h[i] + h[i] : h.slice(i * 2, i * 2 + 2), 16) / 255;
    return 0.2126 * n(0) + 0.7152 * n(1) + 0.0722 * n(2);
  }

  const GIZMO_LEN = 46;
  /** The selected bone, when its move arrows should show (and be draggable). */
  function gizmoBone(sk_: Skeleton | null | undefined): Bone | null {
    if (!sk_ || running() || !showBones() || meshToolOn() || tool() === "bone") return null;
    // Part mode with a part selected: the tools act on the part, so the bone's handles (which would move it) are hidden.
    if (grabTarget() === "part" && mode() === "setup" && selection()?.kind === "slot") return null;
    const id = selectedBoneId();
    const b = id && sk_.boneById_(id);
    // A skin bone outside the shown skin is not posed: no gizmo.
    return b && b.active ? b : null;
  }
  type GizmoPart = "x" | "y" | "xy" | "ring";
  /** The selected tool's gizmo: rotate = a ring, translate = X/Y arrows, scale = X/Y handles along the bone. */
  const gizmoKind = (): "rotate" | "translate" | "scale" | null => {
    const t = tool();
    return t === "select" ? "rotate" : t === "translate" ? "translate" : t === "scale" ? "scale" : null;
  };
  /** Screen-space unit vectors of the bone's own X and Y axes (scale handles follow the bone). */
  function boneAxes(b: Bone): [[number, number], [number, number]] {
    const [ox, oy] = [b.world.x, b.world.y];
    const [ax, ay] = applyM(b.world, 1, 0);
    const [bx, by] = applyM(b.world, 0, 1);
    const norm = (x: number, y: number): [number, number] => {
      const l = Math.hypot(x, -y) || 1;
      return [x / l, -y / l]; // y flips: skeleton is y-up, the screen is y-down
    };
    return [norm(ax - ox, ay - oy), norm(bx - ox, by - oy)];
  }
  /** Which part of the gizmo is under a screen point, or null. */
  function gizmoHit(b: Bone, mx: number, my: number): GizmoPart | null {
    const kind = gizmoKind();
    const sx = skToScreenX(b.world.x);
    const sy = skToScreenY(b.world.y);
    const dx = mx - sx;
    const dy = my - sy;
    if (kind === "rotate") return Math.abs(Math.hypot(dx, dy) - GIZMO_LEN) <= 7 ? "ring" : null;
    if (Math.abs(dx) <= 7 && Math.abs(dy) <= 7) return "xy";
    if (kind === "scale") {
      const [u, v] = boneAxes(b);
      const along = (a: [number, number]) => dx * a[0] + dy * a[1];
      const across = (a: [number, number]) => Math.abs(-dx * a[1] + dy * a[0]);
      if (along(u) > 7 && along(u) <= GIZMO_LEN + 7 && across(u) <= 6) return "x";
      if (along(v) > 7 && along(v) <= GIZMO_LEN + 7 && across(v) <= 6) return "y";
      return null;
    }
    if (dx > 7 && dx <= GIZMO_LEN + 6 && Math.abs(dy) <= 6) return "x";
    if (-dy > 7 && -dy <= GIZMO_LEN + 6 && Math.abs(dx) <= 6) return "y";
    return null;
  }
  function drawGizmo(ctx: CanvasRenderingContext2D, dpr: number, b: Bone) {
    const kind = gizmoKind();
    if (!kind) return;
    const sx = skToScreenX(b.world.x);
    const sy = skToScreenY(b.world.y);
    const dragging = drag?.kind === "bone" && drag.bone === b ? drag : null;
    const active = dragging && dragging.op === kind ? (dragging.axis ?? "xy") : null;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const line = (ex: number, ey: number, color: string, on: boolean, head: "arrow" | "box") => {
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = on ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (head === "box") {
        ctx.fillRect(ex - 5, ey - 5, 10, 10);
        return;
      }
      const ang = Math.atan2(ey - sy, ex - sx);
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(ang) * 8, ey + Math.sin(ang) * 8);
      ctx.lineTo(ex + Math.cos(ang + 2.4) * 7, ey + Math.sin(ang + 2.4) * 7);
      ctx.lineTo(ex + Math.cos(ang - 2.4) * 7, ey + Math.sin(ang - 2.4) * 7);
      ctx.closePath();
      ctx.fill();
    };
    if (kind === "rotate") {
      // A ring around the joint with a handle where the bone points; drag anywhere on the ring to rotate.
      const [u] = boneAxes(b);
      ctx.strokeStyle = dragging?.op === "rotate" ? "#ffcc00" : "#5ab0ffcc";
      ctx.lineWidth = dragging?.op === "rotate" ? 3 : 2;
      ctx.beginPath();
      ctx.arc(sx, sy, GIZMO_LEN, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#ffcc00";
      ctx.beginPath();
      ctx.arc(sx + u[0] * GIZMO_LEN, sy + u[1] * GIZMO_LEN, 5, 0, Math.PI * 2);
      ctx.fill();
      if (dragging?.op === "rotate" && dragging.cur.rotation !== undefined && dragging.base.rotation !== undefined) {
        // On screen the bone turns the way its parent space turns it: mirrored parents flip the direction.
        const pw = b.parent ? b.parent.world : { a: 1, b: 0, c: 0, d: 1 };
        const flip = pw.a * pw.d - pw.b * pw.c < 0 ? -1 : 1;
        const delta = dragging.cur.rotation - dragging.base.rotation;
        const startAngle = Math.atan2(skToScreenY(dragging.start[1]) - sy, skToScreenX(dragging.start[0]) - sx);
        drawTurnReadout(ctx, sx, sy, startAngle, delta * flip, dragging.cur.rotation, "#5ab0ff");
      }
    } else if (kind === "scale") {
      const [u, v] = boneAxes(b);
      line(sx + u[0] * GIZMO_LEN, sy + u[1] * GIZMO_LEN, "#ff5d5d", active === "x", "box");
      line(sx + v[0] * GIZMO_LEN, sy + v[1] * GIZMO_LEN, "#3ddc84", active === "y", "box");
    } else {
      line(sx + GIZMO_LEN, sy, "#ff5d5d", active === "x", "arrow");
      line(sx, sy - GIZMO_LEN, "#3ddc84", active === "y", "arrow");
    }
    if (kind !== "rotate") {
      ctx.fillStyle = active === "xy" ? "#ffcc00" : "#ffcc00cc";
      ctx.strokeStyle = "#000a";
      ctx.lineWidth = 1;
      ctx.fillRect(sx - 4.5, sy - 4.5, 9, 9);
      ctx.strokeRect(sx - 4.5, sy - 4.5, 9, 9);
    }
    ctx.restore();
  }

  /** The hover preview: a light dashed outline on the part a click would grab, a glow along the bone that would move. */
  function drawHoverPick(ctx: CanvasRenderingContext2D, v: { x: number; y: number; zoom: number }, sk_: Skeleton, h: NonNullable<typeof hoverPick>) {
    const d = store.doc;
    ctx.save();
    ctx.setTransform(v.zoom, 0, 0, -v.zoom, v.x + d.originX * v.zoom, v.y + d.originY * v.zoom);
    if (h.slot && !selectedSlotIds().includes(h.slot)) {
      const slot = sk_.slotById_(h.slot);
      const poly = slot && partShape(sk_, slot);
      if (poly) {
        ctx.beginPath();
        for (let i = 0; i < poly.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, poly[i], poly[i + 1]);
        ctx.closePath();
        // A dark edge under a bright dashed line, so it reads on light and dark art alike.
        ctx.strokeStyle = "#000000aa";
        ctx.lineWidth = 3.5 / v.zoom;
        ctx.stroke();
        ctx.strokeStyle = "#8ad4ff";
        ctx.lineWidth = 2 / v.zoom;
        ctx.setLineDash([6 / v.zoom, 4 / v.zoom]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (h.bone && !selectedBoneIds().includes(h.bone)) {
      const b = sk_.boneById_(h.bone);
      if (b) {
        const [ex, ey] = applyM(b.world, Math.max(b.data.length, 0.001), 0);
        ctx.strokeStyle = "#ffffffaa";
        ctx.lineWidth = 6 / v.zoom;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(b.world.x, b.world.y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Part mode: the selected part's gizmo (ring, scale handles or arrows at its origin, along its own axes), or null. */
  function gizmoPart(sk_: Skeleton | null | undefined): { slot: Slot; o: [number, number]; u: [number, number]; v: [number, number] } | null {
    if (!sk_ || running() || meshToolOn() || grabTarget() !== "part" || mode() !== "setup" || !gizmoKind()) return null;
    const sel = selection();
    if (sel?.kind !== "slot") return null;
    const slot = sk_.slotById_(sel.id);
    const att = slot ? sk_.getAttachment(slot) : null;
    if (!slot || !att || !movableAttachment(att) || slotOpacity(slot.data.id) <= 0) return null;
    const w = slot.bone.world;
    const r = (att.rotation * Math.PI) / 180;
    const [ox, oy] = applyM(w, att.x, att.y);
    const dir = (lx: number, ly: number): [number, number] => {
      const [px, py] = applyM(w, att.x + lx, att.y + ly);
      const dx = px - ox;
      const dy = -(py - oy); // screen y is down
      const l = Math.hypot(dx, dy) || 1;
      return [dx / l, dy / l];
    };
    return { slot, o: [skToScreenX(ox), skToScreenY(oy)], u: dir(Math.cos(r), Math.sin(r)), v: dir(-Math.sin(r), Math.cos(r)) };
  }
  function partGizmoHit(g: NonNullable<ReturnType<typeof gizmoPart>>, mx: number, my: number): GizmoPart | null {
    const kind = gizmoKind();
    const dx = mx - g.o[0];
    const dy = my - g.o[1];
    if (kind === "rotate") return Math.abs(Math.hypot(dx, dy) - GIZMO_LEN) <= 7 ? "ring" : null;
    if (Math.abs(dx) <= 7 && Math.abs(dy) <= 7) return "xy";
    const along = (a: [number, number]) => dx * a[0] + dy * a[1];
    const across = (a: [number, number]) => Math.abs(-dx * a[1] + dy * a[0]);
    const axes: [[number, number], [number, number]] = kind === "scale" ? [g.u, g.v] : [[1, 0], [0, -1]];
    if (along(axes[0]) > 7 && along(axes[0]) <= GIZMO_LEN + 7 && across(axes[0]) <= 6) return "x";
    if (along(axes[1]) > 7 && along(axes[1]) <= GIZMO_LEN + 7 && across(axes[1]) <= 6) return "y";
    return null;
  }
  /**
   * Live readout on a ring while it is dragged: a wedge from where the drag started to where it is now, and a label
   * with the change and the result ("+35.0° · 125.0°"). Angles are in screen space (degrees, counter-clockwise up).
   */
  function drawTurnReadout(ctx: CanvasRenderingContext2D, sx: number, sy: number, startScreenAngle: number, delta: number, result: number, color: string) {
    const a0 = startScreenAngle;
    const a1 = a0 - (delta * Math.PI) / 180; // canvas angles run clockwise
    ctx.fillStyle = color + "59";
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.arc(sx, sy, GIZMO_LEN, a0, a1, delta > 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(a0) * GIZMO_LEN, sy + Math.sin(a0) * GIZMO_LEN);
    ctx.stroke();
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
    readout(ctx, sx, sy, `${sign}${Math.abs(delta).toFixed(1)}° · ${result.toFixed(1)}°`);
  }
  /** A small label above a ring (dark pill, readable on any art). */
  function readout(ctx: CanvasRenderingContext2D, sx: number, sy: number, text: string) {
    ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    const w = ctx.measureText(text).width + 12;
    const x = sx - w / 2;
    const y = sy - GIZMO_LEN - 26;
    ctx.fillStyle = "#15171ce6";
    ctx.beginPath();
    ctx.roundRect(x, y, w, 19, 5);
    ctx.fill();
    ctx.fillStyle = "#ffe08a";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 6, y + 10);
  }
  function drawPartGizmo(ctx: CanvasRenderingContext2D, dpr: number, g: NonNullable<ReturnType<typeof gizmoPart>>) {
    const kind = gizmoKind();
    const [sx, sy] = g.o;
    const dragging = drag?.kind === "part" || drag?.kind === "attachment";
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const handle = (a: [number, number], color: string, head: "arrow" | "box") => {
      const ex = sx + a[0] * GIZMO_LEN;
      const ey = sy + a[1] * GIZMO_LEN;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (head === "box") return ctx.fillRect(ex - 5, ey - 5, 10, 10);
      const ang = Math.atan2(ey - sy, ex - sx);
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(ang) * 8, ey + Math.sin(ang) * 8);
      ctx.lineTo(ex + Math.cos(ang + 2.4) * 7, ey + Math.sin(ang + 2.4) * 7);
      ctx.lineTo(ex + Math.cos(ang - 2.4) * 7, ey + Math.sin(ang - 2.4) * 7);
      ctx.closePath();
      ctx.fill();
    };
    if (kind === "rotate") {
      // The part's own ring (orange, so it isn't mistaken for a bone's): its handle shows where the part points.
      ctx.strokeStyle = dragging ? "#ffcc00" : "#ff9f43dd";
      ctx.lineWidth = dragging ? 3 : 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(sx, sy, GIZMO_LEN, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#ffcc00";
      ctx.beginPath();
      ctx.arc(sx + g.u[0] * GIZMO_LEN, sy + g.u[1] * GIZMO_LEN, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === "scale") {
      handle(g.u, "#ff5d5d", "box");
      handle(g.v, "#3ddc84", "box");
    } else {
      handle([1, 0], "#ff5d5d", "arrow");
      handle([0, -1], "#3ddc84", "arrow");
    }
    if (drag?.kind === "part" && drag.parts[0]?.slotId === g.slot.data.id) {
      const startAngle = Math.atan2(skToScreenY(drag.start[1]) - sy, skToScreenX(drag.start[0]) - sx);
      if (drag.op === "rotate") {
        const after = partProps(drag.parts[0], "rotate", drag.pivot, drag.amount).rotation as number;
        drawTurnReadout(ctx, sx, sy, startAngle, drag.amount, after, "#ffcc00");
      } else readout(ctx, sx, sy, `${(drag.amount * 100).toFixed(0)}%`);
    }
    // The pivot: what the part turns and scales around.
    ctx.fillStyle = "#ff9f43";
    ctx.strokeStyle = "#000a";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(sx, sy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Bones selected together (rings on their joints, a bar along each) and the box being dragged. */
  function drawMultiSelection(ctx: CanvasRenderingContext2D, dpr: number, sk_: Skeleton) {
    const ids = multiBones();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (ids.length > 1 && showBones() && !running()) {
      ctx.strokeStyle = "#ffcc00";
      ctx.lineWidth = 2;
      for (const id of ids) {
        const b = sk_.boneById_(id);
        if (!b) continue;
        const ox = skToScreenX(b.world.x);
        const oy = skToScreenY(b.world.y);
        const [tx, ty] = applyM(b.world, b.data.length, 0);
        ctx.globalAlpha = 0.55;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(skToScreenX(tx), skToScreenY(ty));
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ox, oy, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (drag?.kind === "lasso" && drag.pts.length > 1) {
      ctx.fillStyle = drag.mode === "remove" ? "#ff5d5d22" : "#5b8cff22";
      ctx.strokeStyle = drag.mode === "remove" ? "#ff5d5d" : "#5b8cff";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      drag.pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    if (drag?.kind === "marquee") {
      const [x0, y0] = drag.start;
      const [x1, y1] = drag.end;
      ctx.fillStyle = drag.mode === "remove" ? "#ff5d5d22" : "#5b8cff22";
      ctx.strokeStyle = drag.mode === "remove" ? "#ff5d5d" : "#5b8cff";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    ctx.restore();
  }

  /** Pose drag: the chain highlighted, and a line from the grabbed point to the pointer. */
  function drawPoseTarget(ctx: CanvasRenderingContext2D, dpr: number, d: Extract<Drag, { kind: "pose" }>) {
    const [ex, ey] = poseEffector({ bones: d.chain, local: d.local });
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = "#ffcc00";
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    for (const b of d.chain) {
      const [tx, ty] = applyM(b.world, b.data.length, 0);
      ctx.moveTo(skToScreenX(b.world.x), skToScreenY(b.world.y));
      ctx.lineTo(skToScreenX(tx), skToScreenY(ty));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(skToScreenX(ex), skToScreenY(ey));
    ctx.lineTo(skToScreenX(d.target[0]), skToScreenY(d.target[1]));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffcc00";
    ctx.beginPath();
    ctx.arc(skToScreenX(d.target[0]), skToScreenY(d.target[1]), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** Ghost poses at ±step·i frames, tinted (past = red, future = green), drawn under the current pose. */
  function drawOnionSkins(ctx: CanvasRenderingContext2D, v: { x: number; y: number; zoom: number }, images: (id: string) => CanvasImageSource | null) {
    const anim = currentAnimation();
    if (!anim) return;
    if (!ghost || ghostRev !== rev()) {
      ghost = new Skeleton(store.doc);
      ghostRev = rev();
    }
    ghostCanvas ??= document.createElement("canvas");
    if (ghostCanvas.width !== canvas.width || ghostCanvas.height !== canvas.height) {
      ghostCanvas.width = canvas.width;
      ghostCanvas.height = canvas.height;
    }
    const gctx = ghostCanvas.getContext("2d")!;
    const gr = new CanvasRenderer(gctx, images);
    const ghostAt = (a: typeof anim, t: number, tint: string, alpha: number) => {
      ghost!.setToSetupPose();
      applyAnimation(ghost!, a, t);
      ghost!.updateWorldTransform();
      gr.render(ghost!, { view: v, clear: true, background: null });
      gctx.setTransform(1, 0, 0, 1, 0, 0);
      gctx.globalCompositeOperation = "source-atop";
      gctx.globalAlpha = 0.55;
      gctx.fillStyle = tint;
      gctx.fillRect(0, 0, ghostCanvas!.width, ghostCanvas!.height);
      gctx.globalAlpha = 1;
      gctx.globalCompositeOperation = "source-over";
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = alpha;
      ctx.drawImage(ghostCanvas!, 0, 0);
      ctx.globalAlpha = 1;
    };
    // Another animation: one blue ghost, at the playhead's time or its first / last frame.
    const other = onionFrom() && onionFrom() !== anim.id ? store.doc.animations.find((a) => a.id === onionFrom()) : undefined;
    if (other) {
      const d = animationDuration(other);
      const at = onionAt() === "start" ? 0 : onionAt() === "end" ? d : Math.min(time(), d);
      return ghostAt(other, at, "#3c8cff", 0.5);
    }
    const fps = store.doc.fps || 30;
    const dur = animationDuration(anim);
    const count = onionCount();
    // Farthest first so nearer ghosts sit on top.
    for (let i = count; i >= 1; i--)
      for (const dir of [-1, 1]) {
        const t = time() + (dir * i * onionStep()) / fps;
        if (t < -1e-6 || t > dur + 1e-6) continue;
        ghostAt(anim, t, dir < 0 ? "#ff4a6a" : "#2fd47a", 0.45 * (1 - (i - 1) / (count + 1)));
      }
  }

  /** Motion paths: per selected bone, its tip (origin for bones without length) at every frame of the animation. */
  let pathCache: { key: string; paths: { id: string; pts: number[]; keyed: Set<number> }[] } | null = null;
  function motionPathSamples(): { id: string; pts: number[]; keyed: Set<number> }[] {
    const anim = currentAnimation();
    const ids = selectedBoneIds();
    if (!anim || !ids.length) return [];
    const fps = store.doc.fps || 30;
    const key = `${rev()}|${anim.id}|${fps}|${ids.join(",")}`;
    if (pathCache?.key === key) return pathCache.paths;
    if (!ghost || ghostRev !== rev()) {
      ghost = new Skeleton(store.doc);
      ghostRev = rev();
    }
    const g = ghost;
    const bones = ids.map((id) => g.boneById_(id)).filter((b): b is Bone => !!b);
    const frames = Math.max(1, Math.round(animationDuration(anim) * fps));
    const paths = bones.map((b) => {
      // Frames where one of the bone's own timelines has a key: drawn bigger.
      const keyed = new Set<number>();
      for (const tl of anim.timelines) if (tl.target === "bone" && tl.id === b.data.id) for (const k of tl.keys as { time: number }[]) keyed.add(Math.round(k.time * fps));
      return { id: b.data.id, pts: [] as number[], keyed };
    });
    for (let f = 0; f <= frames; f++) {
      g.setToSetupPose();
      applyAnimation(g, anim, f / fps);
      g.updateWorldTransform();
      bones.forEach((b, i) => {
        const w = b.world;
        const len = b.data.length;
        paths[i].pts.push(w.x + w.a * len, w.y + w.c * len);
      });
    }
    pathCache = { key, paths };
    return paths;
  }

  /** The selected bones' paths over the current animation: a line through every frame, keys as bigger dots. */
  function drawMotionPaths(ctx: CanvasRenderingContext2D, v: { x: number; y: number; zoom: number }, dpr: number) {
    const paths = motionPathSamples();
    if (!paths.length) return;
    const d = store.doc;
    const fps = d.fps || 30;
    const sx = (x: number) => v.x + (x + d.originX) * v.zoom;
    const sy = (y: number) => v.y + (d.originY - y) * v.zoom;
    const now = Math.round(time() * fps);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const p of paths) {
      const n = p.pts.length / 2;
      ctx.beginPath();
      for (let i = 0; i < n; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, sx(p.pts[i * 2]), sy(p.pts[i * 2 + 1]));
      ctx.strokeStyle = "#ffb02e";
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
      for (let i = 0; i < n; i++) {
        const key = p.keyed.has(i);
        // Past frames dimmer than future ones, so the direction of travel reads at a glance.
        ctx.globalAlpha = i < now ? 0.5 : 0.95;
        ctx.fillStyle = key ? "#ffe08a" : "#ffb02e";
        ctx.beginPath();
        ctx.arc(sx(p.pts[i * 2]), sy(p.pts[i * 2 + 1]), (key ? 3.5 : 1.6) * dpr, 0, Math.PI * 2);
        ctx.fill();
        if (key) {
          ctx.strokeStyle = "#7a4a00";
          ctx.lineWidth = 1 * dpr;
          ctx.stroke();
        }
      }
      // The current frame: a ring.
      const c = Math.min(Math.max(now, 0), n - 1);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(sx(p.pts[c * 2]), sy(p.pts[c * 2 + 1]), 5 * dpr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function currentWeights(t: MeshTarget): WeightTable {
    const same = (o: MeshTarget) => o.slotId === t.slotId && o.name === t.name;
    if (drag?.kind === "paint") {
      if (same(drag.t)) return drag.table;
      const o = drag.others.find((x) => same(x.t));
      if (o) return o.table;
    }
    const key = `${t.slotId}|${t.name}`;
    if (wtCache?.rev !== rev()) wtCache = { rev: rev(), tables: new Map() };
    let table = wtCache.tables.get(key);
    if (!table) wtCache.tables.set(key, (table = weightTable(t)));
    return table;
  }

  /** Vertices, edges and (weights tool) weight heat map of the selected mesh, and of the other selected meshes while painting. */
  function drawMeshOverlay(ctx: CanvasRenderingContext2D, v: { x: number; y: number; zoom: number }, shown: Skeleton) {
    const t = meshTarget();
    if (!t) return;
    if (tool() === "weights") for (const o of otherMeshTargets(t)) drawMeshOverlayFor(ctx, v, shown, o, false);
    drawMeshOverlayFor(ctx, v, shown, t, true);
  }

  function drawMeshOverlayFor(ctx: CanvasRenderingContext2D, v: { x: number; y: number; zoom: number }, shown: Skeleton, t: MeshTarget, primary: boolean) {
    const slot = shown.slotById_(t.slotId);
    const att = slot && shown.getAttachment(slot, t.name);
    if (!slot || !att || att.type !== "mesh") return;
    const d = store.doc;
    const wv = shown.attachmentWorldVertices(slot, att);
    const tris = att.triangles;
    const px = 1 / v.zoom;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(v.zoom, 0, 0, -v.zoom, v.x + d.originX * v.zoom, v.y + d.originY * v.zoom);
    const painting = tool() === "weights";
    const bone = weightBone();
    const table = painting ? currentWeights(t) : null;
    const w = (i: number) => (table && bone ? (table[i]?.get(bone) ?? 0) : 0);
    const wvView = weightView();
    const boneIndex = new Map(d.skeleton.bones.map((b, i) => [b.id, i]));
    const colorOf = (id: string) => boneColor(boneIndex.get(id) ?? 0);
    if (table) {
      // Smooth gradient: every bone's colour blended by the weights (Overlay), or the painted bone's heat map.
      const vc = table.map((m, i) => (wvView.overlay ? blendColor(m, colorOf) : heatRgb(w(i))));
      // Drawn opaque on its own layer, then blended in once: half-transparent pieces would show their seams.
      overlayLayer ??= document.createElement("canvas");
      if (overlayLayer.width !== canvas.width || overlayLayer.height !== canvas.height) {
        overlayLayer.width = canvas.width;
        overlayLayer.height = canvas.height;
      }
      const oc = overlayLayer.getContext("2d")!;
      oc.setTransform(1, 0, 0, 1, 0, 0);
      oc.clearRect(0, 0, overlayLayer.width, overlayLayer.height);
      oc.setTransform(v.zoom, 0, 0, -v.zoom, v.x + d.originX * v.zoom, v.y + d.originY * v.zoom);
      oc.lineWidth = 1 / v.zoom;
      for (let k = 0; k < tris.length; k += 3) {
        const [a, b, c] = [tris[k], tris[k + 1], tris[k + 2]];
        fillGradientTriangle(oc, [[wv[a * 2], wv[a * 2 + 1]], [wv[b * 2], wv[b * 2 + 1]], [wv[c * 2], wv[c * 2 + 1]]], [vc[a], vc[b], vc[c]], 1);
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 0.55;
      ctx.drawImage(overlayLayer, 0, 0);
      ctx.restore();
    }
    ctx.beginPath();
    for (let k = 0; k < tris.length; k += 3)
      for (let e = 0; e < 3; e++) {
        const a = tris[k + e];
        const b = tris[k + ((e + 1) % 3)];
        ctx.moveTo(wv[a * 2], wv[a * 2 + 1]);
        ctx.lineTo(wv[b * 2], wv[b * 2 + 1]);
      }
    ctx.strokeStyle = "#ffffff66";
    ctx.lineWidth = px * dpr;
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < att.hull; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, wv[i * 2], wv[i * 2 + 1]);
    ctx.closePath();
    ctx.strokeStyle = "#5b8cff";
    ctx.lineWidth = 2 * px * dpr;
    ctx.stroke();
    const sel = new Set(primary ? meshSel() : []);
    const hv = primary ? hoverVertex() : -1;
    const sz = 3.5 * px * dpr;
    if (!painting && softSelect() && sel.size) {
      // Soft selection reach: vertices that will follow, more opaque the more they move.
      const R = softRadius() / view.zoom;
      const sv = setupVertices(t);
      for (let i = 0; i < wv.length / 2; i++) {
        if (sel.has(i)) continue;
        let d = Infinity;
        for (const j of sel) d = Math.min(d, Math.hypot(sv[i * 2] - sv[j * 2], sv[i * 2 + 1] - sv[j * 2 + 1]));
        if (d >= R) continue;
        const f = softStrength() * falloff(softShape(), d / R);
        ctx.beginPath();
        ctx.arc(wv[i * 2], wv[i * 2 + 1], sz * 2.4, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 150, 60, ${0.15 + 0.6 * f})`;
        ctx.fill();
      }
    }
    for (let i = 0; i < wv.length / 2; i++) {
      const x = wv[i * 2];
      const y = wv[i * 2 + 1];
      ctx.fillStyle = painting ? heat(w(i)) : sel.has(i) ? "#ffcc00" : i < att.hull ? "#8ad4ff" : "#ffffff";
      ctx.strokeStyle = "#000000aa";
      ctx.lineWidth = px * dpr;
      if (painting && table && wvView.pies && (!wvView.selectedOnly || sel.has(i))) {
        // A pie of every bone's share on this vertex, in the bones' colours.
        drawPie(ctx, x, y, sz * 1.7, table[i], colorOf, px * dpr);
      } else if (painting) {
        ctx.beginPath();
        ctx.arc(x, y, sz, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(x - sz, y - sz, sz * 2, sz * 2);
        ctx.strokeRect(x - sz, y - sz, sz * 2, sz * 2);
      }
      if (painting && sel.has(i)) {
        // Direct weights: selected vertices get a yellow ring.
        ctx.beginPath();
        ctx.arc(x, y, sz * 1.8, 0, Math.PI * 2);
        ctx.strokeStyle = "#ffcc00";
        ctx.lineWidth = 2 * px * dpr;
        ctx.stroke();
      }
      if (i === hv) {
        ctx.beginPath();
        ctx.arc(x, y, sz * 2.2, 0, Math.PI * 2);
        ctx.strokeStyle = "#ffcc00";
        ctx.lineWidth = 1.5 * px * dpr;
        ctx.stroke();
      }
    }
    if (primary && painting && hoverPt && weightMode() === "brush") {
      ctx.beginPath();
      ctx.arc(hoverPt[0], hoverPt[1], (brushRadius() / view.zoom), 0, Math.PI * 2);
      ctx.strokeStyle = brushMode() === "add" ? "#ffffffcc" : "#ff8a8acc";
      ctx.setLineDash([4 * px * dpr, 3 * px * dpr]);
      ctx.lineWidth = 1.5 * px * dpr;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  /** Index of the mesh vertex under (x, y) in skeleton space, or -1. */
  function pickVertex(world: ArrayLike<number>, x: number, y: number): number {
    let best = -1;
    let bestD = 8 / view.zoom;
    for (let i = 0; i < world.length / 2; i++) {
      const d = Math.hypot(world[i * 2] - x, world[i * 2 + 1] - y);
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Mesh / weights tool pointer-down. */
  function meshDown(e: PointerEvent, x: number, y: number) {
    const target = meshTarget();
    if (target) {
      const world = meshVerts(target);
      const hull = world.slice(0, target.att.hull * 2);
      if (tool() === "mesh") {
        const hit = pickVertex(world, x, y);
        if (hit >= 0) {
          let sel = meshSel();
          if (e.shiftKey) sel = sel.includes(hit) ? sel.filter((i) => i !== hit) : [...sel, hit];
          else if (!sel.includes(hit)) sel = [hit];
          setMeshSel(sel);
          if (sel.includes(hit)) {
            // Soft selection: unselected vertices near the selection follow with a smooth falloff.
            let soft: Map<number, { base: [number, number]; f: number }> | undefined;
            if (softSelect()) {
              const R = softRadius() / view.zoom;
              soft = new Map();
              for (let i = 0; i < world.length / 2; i++) {
                if (sel.includes(i)) continue;
                let d = Infinity;
                for (const j of sel) d = Math.min(d, Math.hypot(world[i * 2] - world[j * 2], world[i * 2 + 1] - world[j * 2 + 1]));
                if (d < R) soft.set(i, { base: [world[i * 2], world[i * 2 + 1]], f: softStrength() * falloff(softShape(), d / R) });
              }
            }
            const ffd = mode() === "animate" && sk ? { base: currentDeform(sk, target), offsets: null } : undefined;
            if (ffd && target.att.linked) {
              toast("This linked mesh takes its deform from its parent: select the parent mesh to deform it", "info");
              return;
            }
            drag = { kind: "vertex", t: target, start: [x, y], anchor: hit, base: new Map(sel.map((i) => [i, [world[i * 2], world[i * 2 + 1]]])), moved: new Map(), preview: null, soft, ffd };
          }
          return;
        }
        // Empty space: drag a lasso around vertices (Shift adds, Ctrl/⌘ removes); a plain click keeps its old meaning.
        const mod = e.ctrlKey || e.metaKey;
        const click = () => {
          if (mod && mode() === "animate") return void toast("Vertices are added and removed in Setup mode; in Animate mode dragging them keys a deform", "info");
          if (mod) {
            const axis = meshMirrorAdd();
            if (axis) {
              const added = addVertices(target, [[x, y], reflect(x, y, mirrorLine(target, axis))]);
              if (added.length) setMeshSel(added);
              return;
            }
            const idx = addVertex(target, x, y, pointInPolygon(x, y, hull));
            if (idx >= 0) setMeshSel([idx]);
            return;
          }
          const slot = pickSlot(x, y);
          if (!slot || slot.data.id === target.slotId) return void setMeshSel([]);
          setSelection({ kind: "slot", id: slot.data.id });
          if (sk?.getAttachment(slot)?.type !== "mesh") toast(`Select a mesh attachment to edit its vertices or weights (paths and bounding boxes: Pen tool, ${kbd("tool.pen")})`, "info");
        };
        const p: [number, number] = [skToScreenX(x), skToScreenY(y)];
        drag = { kind: "lasso", t: target, pts: [p], mode: e.shiftKey ? "add" : mod ? "remove" : "replace", click };
        return;
      } else if (weightMode() === "direct") {
        // Direct weights: click vertices to select them (shift adds/removes); the panel sets their weights.
        const hit = pickVertex(world, x, y);
        if (hit >= 0) {
          const sel = meshSel();
          setMeshSel(e.shiftKey ? (sel.includes(hit) ? sel.filter((i) => i !== hit) : [...sel, hit]) : [hit]);
          return;
        }
        if (pointInPolygon(x, y, hull)) {
          if (!e.shiftKey) setMeshSel([]);
          return;
        }
      } else {
        if (e.shiftKey) {
          const b = pickBone(x, y);
          if (b) setWeightBone(b.data.id);
          return;
        }
        const r = brushRadius() / view.zoom;
        const isNear = (w: number[], h: number[]) => pointInPolygon(x, y, h) || w.some((_, i) => i % 2 === 0 && Math.hypot(w[i] - x, w[i + 1] - y) <= r);
        // Every selected mesh is painted by the same strokes (the weights panel's bone applies to all of them).
        const others = otherMeshTargets(target).map((t) => {
          const w = meshVerts(t);
          return { t, world: w, hull: w.slice(0, t.att.hull * 2) };
        });
        if (isNear(world, hull) || others.some((o) => isNear(o.world, o.hull))) {
          const bone = weightBone();
          if (!bone) return void toast("Pick a bone to paint in the weights panel", "error");
          const table = weightTable(target);
          const changed = new Set(paintDab(table, world, x, y, r, brushStrength(), bone, brushMode(), brushShape()));
          const painted = others.map((o) => {
            const tb = weightTable(o.t);
            return { t: o.t, table: tb, world: o.world, changed: new Set(paintDab(tb, o.world, x, y, r, brushStrength(), bone, brushMode(), brushShape())) };
          });
          drag = { kind: "paint", t: target, table, world, changed, others: painted, last: [x, y], carry: 0 };
          return;
        }
      }
    }
    // No mesh under the cursor: select whatever slot is there.
    const slot = pickSlot(x, y);
    setSelection(slot ? { kind: "slot", id: slot.data.id } : null);
    if (slot && sk?.getAttachment(slot)?.type !== "mesh") toast(`Select a mesh attachment to edit its vertices or weights (paths and bounding boxes: Pen tool, ${kbd("tool.pen")})`, "info");
  }

  // ---------------- grid, rulers, guides, snapping ----------------

  /** Skeleton-space coordinate of a screen (CSS px) position, per axis. */
  const screenToSkX = (mx: number) => (mx - view.x) / view.zoom - store.doc.originX;
  const screenToSkY = (my: number) => store.doc.originY - (my - view.y) / view.zoom;
  const skToScreenX = (x: number) => view.x + (x + store.doc.originX) * view.zoom;
  const skToScreenY = (y: number) => view.y + (store.doc.originY - y) * view.zoom;

  /** A "nice" spacing (1, 2, 5 × 10^n) so lines are at least `minPx` apart on screen. */
  const niceStep = (minPx: number) => {
    const raw = minPx / view.zoom;
    const p = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 5, 10].map((k) => k * p).find((v) => v >= raw) ?? 10 * p;
  };

  /** One line per artboard pixel (pixel art), on whole artboard pixels whatever the origin. Fades in with zoom. */
  function drawPixelGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const z = view.zoom;
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(160,170,200,${Math.min(0.22, 0.06 + (z - PIXEL_GRID_MIN_ZOOM) * 0.012).toFixed(3)})`;
    ctx.beginPath();
    for (let n = Math.floor(-view.x / z), end = (w - view.x) / z; n <= end; n++) {
      const sx = Math.round(view.x + n * z) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let n = Math.floor(-view.y / z), end = (h - view.y) / z; n <= end; n++) {
      const sy = Math.round(view.y + n * z) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();
  }

  function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number) {
    let step = viewAids().gridSize;
    // Thin out when zoomed far out so the grid never turns into a solid wash.
    while (step * view.zoom < 6) step *= 5;
    const x0 = Math.floor(screenToSkX(0) / step) * step;
    const x1 = screenToSkX(w);
    const y0 = Math.floor(screenToSkY(h) / step) * step;
    const y1 = screenToSkY(0);
    const line = (major: boolean) => {
      ctx.strokeStyle = major ? "rgba(110,140,255,0.32)" : "rgba(110,140,255,0.14)";
    };
    ctx.lineWidth = 1;
    for (const major of [false, true]) {
      line(major);
      ctx.beginPath();
      for (let x = x0; x <= x1; x += step) {
        if (Math.abs(Math.round(x / step) % 5) === 0 !== major) continue;
        const sx = Math.round(skToScreenX(x)) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      }
      for (let y = y0; y <= y1; y += step) {
        if (Math.abs(Math.round(y / step) % 5) === 0 !== major) continue;
        const sy = Math.round(skToScreenY(y)) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      ctx.stroke();
    }
  }

  function drawGuidesAndSnaps(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (viewAids().rulers) {
      const live = drag?.kind === "guide" ? drag.guide : null;
      const list = live ? [...guides().filter((g) => g.id !== live.id), live] : guides();
      ctx.lineWidth = 1;
      for (const g of list) {
        ctx.strokeStyle = g === live ? "#67e8f9" : "rgba(34,211,238,0.85)";
        ctx.beginPath();
        if (g.axis === "x") {
          const sx = Math.round(skToScreenX(g.pos)) + 0.5;
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, h);
        } else {
          const sy = Math.round(skToScreenY(g.pos)) + 0.5;
          ctx.moveTo(0, sy);
          ctx.lineTo(w, sy);
        }
        ctx.stroke();
      }
    }
    if (!snapLines.length) return;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    for (const l of snapLines) {
      ctx.strokeStyle = SNAP_COLORS[l.kind] ?? "#ff4fa3";
      ctx.beginPath();
      if (l.axis === "x") {
        const sx = Math.round(skToScreenX(l.value)) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      } else {
        const sy = Math.round(skToScreenY(l.value)) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      ctx.stroke();
      if (l.kind === "point" && l.other !== undefined) {
        // Mark the point we aligned with.
        const [px, py] = l.axis === "x" ? [skToScreenX(l.value), skToScreenY(l.other)] : [skToScreenX(l.other), skToScreenY(l.value)];
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(px - 4, py - 4);
        ctx.lineTo(px + 4, py + 4);
        ctx.moveTo(px + 4, py - 4);
        ctx.lineTo(px - 4, py + 4);
        ctx.stroke();
        ctx.setLineDash([5, 4]);
      }
    }
    ctx.setLineDash([]);
  }

  function drawRulers(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#16181dee";
    ctx.fillRect(0, 0, w, RULER);
    ctx.fillRect(0, 0, RULER, h);
    ctx.strokeStyle = "#2f3440";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER + 0.5);
    ctx.lineTo(w, RULER + 0.5);
    ctx.moveTo(RULER + 0.5, 0);
    ctx.lineTo(RULER + 0.5, h);
    ctx.stroke();
    // Artboard span highlighted on both rulers.
    ctx.fillStyle = "rgba(91,140,255,0.12)";
    ctx.fillRect(view.x, 0, store.doc.width * view.zoom, RULER);
    ctx.fillRect(0, view.y, RULER, store.doc.height * view.zoom);
    const step = niceStep(60);
    const minor = step / 5;
    ctx.font = "10px ui-monospace, monospace";
    ctx.fillStyle = "#8a93a6";
    ctx.strokeStyle = "#4a5263";
    ctx.beginPath();
    for (let x = Math.floor(screenToSkX(RULER) / minor) * minor; x <= screenToSkX(w); x += minor) {
      const sx = Math.round(skToScreenX(x)) + 0.5;
      if (sx < RULER) continue;
      const major = Math.abs(Math.round(x / minor) % 5) === 0;
      ctx.moveTo(sx, RULER);
      ctx.lineTo(sx, major ? 4 : RULER - 4);
      if (major) ctx.fillText(fmtRuler(x), sx + 3, 10);
    }
    for (let y = Math.floor(screenToSkY(h) / minor) * minor; y <= screenToSkY(RULER); y += minor) {
      const sy = Math.round(skToScreenY(y)) + 0.5;
      if (sy < RULER) continue;
      const major = Math.abs(Math.round(y / minor) % 5) === 0;
      ctx.moveTo(RULER, sy);
      ctx.lineTo(major ? 4 : RULER - 4, sy);
      if (major) {
        ctx.save();
        ctx.translate(11, sy - 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(fmtRuler(y), 0, 0);
        ctx.restore();
      }
    }
    ctx.stroke();
    // Guide markers and the live cursor position.
    ctx.fillStyle = "#22d3ee";
    for (const g of guides()) {
      if (g.axis === "x") ctx.fillRect(Math.round(skToScreenX(g.pos)) - 1, 0, 3, RULER);
      else ctx.fillRect(0, Math.round(skToScreenY(g.pos)) - 1, RULER, 3);
    }
    if (hoverPt) {
      ctx.fillStyle = "#ffcc00";
      ctx.fillRect(Math.round(skToScreenX(hoverPt[0])), 0, 1, RULER);
      ctx.fillRect(0, Math.round(skToScreenY(hoverPt[1])), RULER, 1);
    }
    ctx.fillStyle = "#1e2128";
    ctx.fillRect(0, 0, RULER, RULER);
  }

  /** Lines and points a drag can snap to; `movingBones` are excluded from the bone smart guides. */
  function snapTargets(movingBones: Set<string> = new Set(), extraPoints: [number, number][] = []): SnapTarget[] {
    const a = viewAids();
    const out: SnapTarget[] = [];
    if (a.snapArtboard) out.push(...artboardTargets(store.doc));
    if (a.snapGuides && a.rulers) for (const g of guides()) out.push({ axis: g.axis, value: g.pos, kind: "guide" });
    if (a.snapBones && sk) {
      const pts: [number, number][] = [];
      for (const b of sk.bones) {
        if (movingBones.has(b.data.id) || !b.active) continue;
        pts.push([b.world.x, b.world.y]);
        if (b.data.length > 0) pts.push(applyM(b.world, b.data.length, 0) as [number, number]);
      }
      out.push(...pointTargets([...pts, ...extraPoints]));
    } else if (extraPoints.length) out.push(...pointTargets(extraPoints));
    return out;
  }

  /** Snap a skeleton-space point for a drag (hold Ctrl/⌘ to bypass). Records the lines to draw. */
  function snap(x: number, y: number, e: { ctrlKey: boolean; metaKey: boolean }, targets: () => SnapTarget[]): [number, number] {
    const a = viewAids();
    if (!a.snap || e.ctrlKey || e.metaKey) {
      snapLines = [];
      return [x, y];
    }
    const r = snapPoint(x, y, targets(), 6 / view.zoom, a.grid && a.snapGrid ? a.gridSize : undefined);
    snapLines = r.lines;
    return [r.x, r.y];
  }

  /** The bone and all bones below it (they move together). */
  function subtree(bone: Bone): Set<string> {
    const out = new Set<string>([bone.data.id]);
    const walk = (b: Bone) => b.children.forEach((c) => (out.add(c.data.id), walk(c)));
    walk(bone);
    return out;
  }

  /**
   * Guide under a screen point (within 4px). Only the select/translate/scale tools grab guides, so drawing
   * bones or editing meshes next to a guide snaps to it instead of moving it.
   */
  function guideAt(mx: number, my: number): Guide | null {
    if (!viewAids().rulers || !["select", "translate", "scale"].includes(tool())) return null;
    let best: Guide | null = null;
    let bestD = 4;
    for (const g of guides()) {
      const d = g.axis === "x" ? Math.abs(skToScreenX(g.pos) - mx) : Math.abs(skToScreenY(g.pos) - my);
      if (d <= bestD) {
        bestD = d;
        best = g;
      }
    }
    return best;
  }

  /** Pointer-down on a ruler (creates a guide) or on a guide (moves it). Returns true when handled. */
  function guideDown(mx: number, my: number): boolean {
    if (!viewAids().rulers) return false;
    if (my < RULER && mx > RULER) {
      drag = { kind: "guide", guide: { id: newGuideId(), axis: "y", pos: screenToSkY(my) }, isNew: true };
      return true;
    }
    if (mx < RULER && my > RULER) {
      drag = { kind: "guide", guide: { id: newGuideId(), axis: "x", pos: screenToSkX(mx) }, isNew: true };
      return true;
    }
    if (mx < RULER && my < RULER) return true; // corner
    const g = guideAt(mx, my);
    if (g) {
      drag = { kind: "guide", guide: { ...g }, isNew: false };
      return true;
    }
    return false;
  }

  function pickBone(x: number, y: number): Bone | null {
    if (!sk) return null;
    let best: Bone | null = null;
    let bestD = 8 / view.zoom;
    for (const b of sk.bones) {
      // Locked bones (lock button in the Skeleton tree) can't be clicked; select them in the tree instead.
      if (!b.active || boneLocked(b.data.id)) continue;
      const [ex, ey] = applyM(b.world, b.data.length, 0);
      const d = segDist(x, y, b.world.x, b.world.y, ex, ey);
      if (d <= bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * What a click at (x, y) grabs with tool `t`: the one rule both the click and the hover preview use. The pick filter
   * (toolbar) can rule out bones or parts; in Part mode a picture wins over a bone drawn across it; a bone hidden under
   * the clicked picture (all its own parts drawn behind it) never wins; bones with no parts always can.
   */
  function pickTarget(x: number, y: number, t: Tool): { bone: Bone | null; slot: Slot | null } {
    const canBones = pickBones();
    const canParts = pickParts();
    const partFirst = grabTarget() === "part" && mode() === "setup" && (t === "select" || t === "rotate" || t === "translate" || t === "scale");
    const partHit = partFirst && canParts ? pickSlot(x, y) : null;
    let bone = partHit || !canBones ? null : pickBone(x, y);
    let slot = partHit ?? (bone || !canParts ? null : pickSlot(x, y));
    if (bone && !partHit && canParts) {
      const top = pickSlot(x, y);
      if (top && top.bone !== bone && hiddenUnder(bone, top)) {
        bone = null;
        slot = top;
      }
    }
    return { bone, slot };
  }

  /** Whether every part on `bone` is drawn behind `slot` (so the bone is hidden under that picture). */
  function hiddenUnder(bone: Bone, slot: { data: { id: string } }): boolean {
    if (!sk) return false;
    const order = new Map(sk.drawList().map((it, i) => [it.slot.data.id, i]));
    const above = order.get(slot.data.id);
    if (above === undefined) return false;
    let own = 0;
    for (const [id, i] of order) {
      const s2 = sk.slotById_(id);
      if (!s2 || s2.bone !== bone) continue;
      own++;
      if (i >= above) return false;
    }
    return own > 0;
  }

  function pickSlot(x: number, y: number) {
    if (!sk) return null;
    for (const it of [...sk.drawList()].reverse()) {
      if (it.outline) continue;
      // Hidden slots (Skeleton tree eye) and locked ones can't be clicked; dimmed ones still can.
      if (slotOpacity(it.slot.data.id) <= 0 || slotLocked(it.slot.data.id)) continue;
      const poly = partShape(sk, it.slot);
      if (poly && pointIn(x, y, poly)) return it.slot;
    }
    return null;
  }

  /** Pointer position in (upright) view space, CSS px. */
  const local = (e: PointerEvent | WheelEvent | DragEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return (turnedView ? unorient(turnedView, x, y) : [x, y]) as readonly [number, number];
  };

  function onDown(e: PointerEvent) {
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already released (or synthetic): dragging still works without capture */
    }
    const [mx, my] = local(e);
    if (e.button === 0 && e.altKey && !spaceDown && tool() === "pen" && !running() && penAltHit(...toSkeleton(mx, my))) {
      // Alt-drag on a knot or handle breaks / pulls handles instead of panning.
      pose(ensureSkeleton(), 0);
      penDown(e, ...toSkeleton(mx, my));
      return;
    }
    if (e.button === 1 || e.button === 2 || e.altKey || spaceDown) {
      drag = { kind: "pan", sx: mx, sy: my, vx: view.x, vy: view.y };
      return;
    }
    if (!running() && !turnedView && guideDown(mx, my)) return;
    const [x, y] = toSkeleton(mx, my);
    if (zView() && !running()) {
      const hit = zl ? zHit(zl, x, y) : null;
      if (hit && zl) {
        setSelection({ kind: "slot", id: hit.slot.data.id });
        zdrag = { from: zl.columns.indexOf(hit), startX: x, x, y };
      } else setSelection(null);
      return;
    }
    if (running()) {
      smInstance()?.pointer("down", x, y);
      return;
    }
    // Make sure picking sees the latest document even if no frame has been drawn since the last edit.
    pose(ensureSkeleton(), 0);
    const t = tool();
    if (t === "pen") {
      penDown(e, x, y);
      return;
    }
    if (t === "mesh" || t === "weights") {
      // Weights are setup data; the Mesh tool works in Animate mode too (dragging vertices keys a deform).
      if (t === "weights" && mode() !== "setup") {
        setMode("setup");
        setPlaying(false);
        toast("Weight painting works in Setup mode", "info");
        pose(ensureSkeleton(), 0);
      }
      meshDown(e, x, y);
      return;
    }
    if (t === "bone") {
      const parentId = selectedBoneId();
      const parent = (parentId && sk?.boneById_(parentId)) || sk?.bones[0] || null;
      const start = snap(x, y, e, () => snapTargets());
      drag = { kind: "create", parent, start, end: start };
      return;
    }
    // The selected part's gizmo (Part mode): the ring turns it, the handles scale it, the arrows and centre move it.
    const pg = gizmoPart(sk);
    const pgHit = pg ? partGizmoHit(pg, mx, my) : null;
    if (pg && pgHit) {
      const k = gizmoKind();
      if (k === "translate" ? startPartMove(pg.slot, x, y) : startPartTurn(pg.slot, k === "scale" ? "scale" : "rotate", x, y)) {
        // Shift-click on the gizmo without dragging still takes the part out of the selection (see deferredToggle).
        deferredToggle = e.shiftKey && !e.ctrlKey && !e.metaKey ? { kind: "slot", id: pg.slot.data.id, at: [mx, my] } : null;
        return;
      }
    }
    // Move arrows of the selected bone: drag the red arrow along X, the green one along Y, the square freely.
    const gz = gizmoBone(sk);
    const gzPart = gz ? gizmoHit(gz, mx, my) : null;
    if (gz && gzPart) {
      const base = { x: gz.x, y: gz.y, rotation: gz.rotation, scaleX: gz.scaleX, scaleY: gz.scaleY };
      const op = gizmoKind() ?? "translate";
      const axis = gzPart === "x" || gzPart === "y" ? gzPart : undefined;
      const group = selectionGroup(gz, op);
      drag = { kind: "bone", op, bone: gz, start: [x, y], startWorld: [gz.world.x, gz.world.y], base, cur: { ...base }, axis, uniform: op === "scale" && gzPart === "xy", group, comp: compensationFor(gz, group) };
      return;
    }
    const { bone, slot } = pickTarget(x, y, t);
    if (t === "pose") {
      // Grab a bone (or the bone of a clicked image): it and its parents bend so the grabbed point follows.
      const grabbed = bone ?? slot?.bone ?? null;
      if (!grabbed) {
        setSelection(null);
        return;
      }
      setSelection({ kind: "bone", id: grabbed.data.id });
      const chain = poseChainFrom(grabbed, e.shiftKey ? 1 : poseChain());
      const base = new Map(chain.map((b) => [b, b.rotation] as [Bone, number]));
      drag = { kind: "pose", chain, local: poseGrabPoint(grabbed, x, y), base, cur: new Map(base), target: [x, y] };
      return;
    }
    const multi = multiBones();
    // Shift-press on something already selected starts a drag (Shift then snaps it); only a Shift-click without
    // moving takes it out of the selection, on release. Shift-press on something new still adds it at once.
    deferredToggle = null;
    const onlyShift = e.shiftKey && !e.ctrlKey && !e.metaKey;
    if (onlyShift && bone && selectedBoneIds().includes(bone.data.id) && (t === "select" || t === "translate" || t === "scale" || t === "rotate"))
      deferredToggle = { kind: "bone", id: bone.data.id, at: [mx, my] };
    else if (onlyShift && slot && selectedSlotIds().includes(slot.data.id) && (t === "select" || t === "translate" || t === "scale" || t === "rotate"))
      deferredToggle = { kind: "slot", id: slot.data.id, at: [mx, my] };
    if (!deferredToggle && bone && (e.shiftKey || e.ctrlKey || e.metaKey) && (t === "select" || t === "translate" || t === "scale")) {
      // Shift-click adds a bone to the selection (or removes it), Ctrl/⌘-click removes.
      const cur = new Set(multi.length ? multi : selectedBoneId() ? [selectedBoneId()!] : []);
      if (cur.has(bone.data.id)) cur.delete(bone.data.id);
      else if (e.shiftKey) cur.add(bone.data.id);
      setMultiBones(cur.size > 1 ? [...cur] : []);
      const first = cur.has(bone.data.id) ? bone.data.id : [...cur][0];
      setSelection(first ? { kind: "bone", id: first } : null);
      return;
    }
    if (!deferredToggle && slot && (e.shiftKey || e.ctrlKey || e.metaKey) && (t === "select" || t === "translate" || t === "scale")) {
      // Parts too: Shift-click adds a part to the selection (or removes it), Ctrl/⌘-click removes.
      toggleInSelection("slot", slot.data.id, e);
      return;
    }
    if (bone) {
      if (!multi.includes(bone.data.id)) setMultiBones([]);
      setMultiSlots([]);
      setSelection({ kind: "bone", id: bone.data.id });
    } else if (slot) {
      setMultiBones([]);
      // Pressing a part that is already in a multi-selection keeps the group (to drag it); any other part replaces it.
      if (!multiSlots().includes(slot.data.id)) setMultiSlots([]);
      setSelection({ kind: "slot", id: slot.data.id });
    } else {
      if (t === "select" || t === "translate" || t === "scale") {
        // Empty space: box select bones (shift adds, Ctrl/⌘ removes).
        drag = { kind: "marquee", start: [mx, my], end: [mx, my], mode: e.shiftKey ? "add" : e.ctrlKey || e.metaKey ? "remove" : "replace" };
        return;
      }
      setMultiBones([]);
      setMultiSlots([]);
      setSelection(null);
      return;
    }
    if (slot && t === "translate" && mode() === "setup" && grabTarget() === "part" && startPartMove(slot, x, y)) return;
    if (slot && !bone && (t === "select" || t === "rotate" || t === "scale") && mode() === "setup" && grabTarget() === "part" && startPartTurn(slot, t === "scale" ? "scale" : "rotate", x, y)) return;
    const target = bone ?? slot!.bone;
    const op = t === "translate" ? "translate" : t === "scale" ? "scale" : "rotate";
    const baseOf = (b: Bone) => ({ x: b.x, y: b.y, rotation: b.rotation, scaleX: b.scaleX, scaleY: b.scaleY });
    const base = baseOf(target);
    const group = bone ? selectionGroup(target, op) : undefined;
    drag = { kind: "bone", op, bone: target, start: [x, y], startWorld: [target.world.x, target.world.y], base, cur: { ...base }, group, comp: compensationFor(target, group) };
  }

  /** Move tool on a part (Part mode): the part, and the other selected parts by the same world offset. */
  function startPartMove(slot: Slot, x: number, y: number): boolean {
    const att = sk!.getAttachment(slot);
    if (!att || !movableAttachment(att)) return false;
    const others = selectedSlotIds()
      .filter((id) => id !== slot.data.id)
      .flatMap((id) => {
        const os = sk!.slotById_(id);
        const oa = os ? sk!.getAttachment(os) : null;
        return os && oa && movableAttachment(oa) ? [{ slotId: id, name: oa.name, base: [oa.x, oa.y] as [number, number], cur: [oa.x, oa.y] as [number, number], inv: invert(os.bone.world) }] : [];
      });
    drag = { kind: "attachment", slotId: slot.data.id, name: att.name, start: [x, y], base: [att.x, att.y], cur: [att.x, att.y], inv: invert(slot.bone.world), preview: null, startWorld: applyM(slot.bone.world, att.x, att.y) as [number, number], others };
    return true;
  }

  /** Rotate / Scale on a part (Part mode): the part turns or grows (and the other selected parts with it), not its bone. */
  function startPartTurn(slot: Slot, op: PartOp, x: number, y: number): boolean {
    const partOf = (id: string): PartState | null => {
      const ps = sk!.slotById_(id);
      const pa = ps ? sk!.getAttachment(ps) : null;
      if (!ps || !pa || !movableAttachment(pa) || (op === "scale" && !scalable(pa) && id === slot.data.id)) return null;
      return { slotId: id, name: pa.name, att: structuredClone(pa), world: { ...ps.bone.world } };
    };
    const grabbed = partOf(slot.data.id);
    if (!grabbed) return false;
    const others = selectedSlotIds().filter((id) => id !== slot.data.id).map(partOf).filter((p): p is PartState => !!p);
    drag = { kind: "part", op, parts: [grabbed, ...others], pivot: partOrigin(grabbed), start: [x, y], amount: op === "rotate" ? 0 : 1, preview: null };
    return true;
  }

  /** With Compensate on: the dragged bones' children (outside the drag), with their world transforms now. */
  function compensationFor(target: Bone, group?: { bone: Bone }[]) {
    if (!compensate()) return undefined;
    const moving = new Set([target, ...(group ?? []).map((g) => g.bone)]);
    const out: NonNullable<Extract<Drag, { kind: "bone" }>["comp"]> = [];
    for (const m of moving)
      for (const c of m.children) {
        if (moving.has(c)) continue;
        const base = { x: c.x, y: c.y, rotation: c.rotation, scaleX: c.scaleX, scaleY: c.scaleY, shearY: c.shearY };
        out.push({ bone: c, world: { ...c.world }, base, cur: { ...base } });
      }
    return out.length ? out : undefined;
  }

  /**
   * The other selected bones that follow when `target` is dragged (rotate and scale: every one in place; translate:
   * only the top-most, so children of moved bones aren't moved twice).
   */
  function selectionGroup(target: Bone, op: "rotate" | "translate" | "scale") {
    const selIds = new Set(multiBones());
    if (selIds.size < 2 || !selIds.has(target.data.id)) return undefined;
    const baseOf = (b: Bone) => ({ x: b.x, y: b.y, rotation: b.rotation, scaleX: b.scaleX, scaleY: b.scaleY });
    const hasSelectedAncestor = (b: Bone) => {
      for (let p = b.parent; p; p = p.parent) if (selIds.has(p.data.id)) return true;
      return false;
    };
    return [...selIds]
      .filter((id) => id !== target.data.id)
      .map((id) => sk!.boneById_(id))
      .filter((b): b is Bone => !!b && (op !== "translate" || !hasSelectedAncestor(b)))
      .map((b) => ({ bone: b, base: baseOf(b), cur: baseOf(b) }));
  }

  function onMove(e: PointerEvent) {
    const [mx, my] = local(e);
    const [x, y] = toSkeleton(mx, my);
    hoverInfo = `x ${x.toFixed(1)}  y ${y.toFixed(1)}  zoom ${(view.zoom * 100).toFixed(0)}%`;
    hoverPt = [x, y];
    if (zdrag) {
      zdrag.x = x;
      zdrag.y = y;
      return;
    }
    if (addKey() !== (e.ctrlKey || e.metaKey)) setAddKey(e.ctrlKey || e.metaKey);
    if (meshToolOn() && drag?.kind !== "vertex") {
      const t = meshTarget();
      const hv = t ? pickVertex(meshVerts(t), x, y) : -1;
      if (hv !== hoverVertex()) setHoverVertex(hv);
    } else if (hoverVertex() !== -1) setHoverVertex(-1);
    if (running()) {
      smInstance()?.pointer("move", x, y);
      if (!drag) return;
    }
    if (!running() && !drag && penMove(e, x, y)) return;
    if (!drag) {
      const g = guideAt(mx, my);
      const onRuler = viewAids().rulers && (mx < RULER || my < RULER);
      setCursorHint(g ? (g.axis === "x" ? "ew-resize" : "ns-resize") : onRuler ? (my < RULER ? "ns-resize" : "ew-resize") : null);
      // Hover preview: outline what a click here would grab, and name it in the status line.
      hoverPick = null;
      const t = tool();
      if (!g && !onRuler && !running() && !meshToolOn() && (t === "select" || t === "rotate" || t === "translate" || t === "scale" || t === "pose")) {
        const { bone, slot } = pickTarget(x, y, t);
        const partMoves = !!slot && grabTarget() === "part" && mode() === "setup" && t !== "pose";
        if (bone) hoverPick = { slot: null, bone: bone.data.id, label: `bone ${bone.data.name}` };
        else if (slot) hoverPick = partMoves ? { slot: slot.data.id, bone: null, label: `part ${slot.data.name}` } : { slot: slot.data.id, bone: slot.bone.data.id, label: `${slot.data.name} → bone ${slot.bone.data.name}` };
        if (hoverPick) hoverInfo += `  ·  ${hoverPick.label}`;
      }
      return;
    }
    if (drag.kind === "guide") {
      const a = viewAids();
      let pos = drag.guide.axis === "x" ? screenToSkX(mx) : screenToSkY(my);
      // Guides snap to the grid (when shown) and to whole units.
      if (a.snap && !e.ctrlKey && !e.metaKey && a.grid && a.snapGrid && Math.abs(pos - Math.round(pos / a.gridSize) * a.gridSize) < 6 / view.zoom) pos = Math.round(pos / a.gridSize) * a.gridSize;
      drag.guide = { ...drag.guide, pos: Math.round(pos) };
      hoverInfo = `guide ${drag.guide.axis} = ${drag.guide.pos}${(drag.guide.axis === "x" ? mx < RULER : my < RULER) ? "  (release to remove)" : ""}`;
      return;
    }
    if (drag.kind === "pose") {
      // Solve from the current preview pose so the chain moves smoothly with the pointer.
      for (const [b, r] of drag.cur) b.rotation = r;
      sk!.updateWorldTransform();
      solvePose({ bones: drag.chain, local: drag.local }, x, y);
      drag.cur = new Map(drag.chain.map((b) => [b, round2(b.rotation)] as [Bone, number]));
      drag.target = [x, y];
      return;
    }
    if (drag.kind === "pan") {
      view.x = drag.vx + (mx - drag.sx);
      view.y = drag.vy + (my - drag.sy);
    } else if (drag.kind === "create") {
      drag.end = snap(x, y, e, () => snapTargets());
    } else if (drag.kind === "vertex") {
      // Snap the grabbed vertex; the rest of the selection follows by the same offset.
      const [ax, ay] = drag.base.get(drag.anchor)!;
      const vdrag = drag;
      const [sx, sy] = snap(ax + x - drag.start[0], ay + y - drag.start[1], e, () => {
        const world = meshVerts(vdrag.t);
        const others: [number, number][] = [];
        for (let i = 0; i < world.length / 2; i++) if (!vdrag.base.has(i)) others.push([world[i * 2], world[i * 2 + 1]]);
        return snapTargets(new Set(), others);
      });
      const dx = sx - ax;
      const dy = sy - ay;
      for (const [i, [bx, by]] of drag.base) drag.moved.set(i, [bx + dx, by + dy]);
      for (const [i, { base: [bx, by], f }] of drag.soft ?? []) drag.moved.set(i, [bx + dx * f, by + dy * f]);
      const t = drag.t;
      if (drag.ffd) {
        if (sk) drag.ffd.offsets = deformInPose(sk, t, drag.ffd.base, drag.moved);
        return;
      }
      const g = buildGeometry(t, movedWorld(t, drag.moved), t.att.hull, identity(t.att.vertices.length / 2), meshWarp());
      if (typeof g !== "string") {
        // Preview on a throwaway copy of the document; the real edit is one op on release.
        drag.preview ??= new Skeleton(structuredClone(store.doc));
        const ps = drag.preview;
        const slot = ps.slotById_(t.slotId);
        const att = slot && ps.getAttachment(slot, t.name);
        if (att && att.type === "mesh") Object.assign(att, g);
      }
    } else if (drag.kind === "paint") {
      // Dabs at a fixed spacing along the stroke, so the result doesn't depend on mouse speed or event rate.
      const r = brushRadius() / view.zoom;
      const spacing = r * 0.25;
      const [lx, ly] = drag.last;
      const dist = Math.hypot(x - lx, y - ly);
      let s2 = spacing - drag.carry;
      while (s2 <= dist) {
        const f = s2 / dist;
        const px = lx + (x - lx) * f;
        const py = ly + (y - ly) * f;
        for (const v of paintDab(drag.table, drag.world, px, py, r, brushStrength() * 0.25, weightBone()!, brushMode(), brushShape())) drag.changed.add(v);
        for (const o of drag.others) for (const v of paintDab(o.table, o.world, px, py, r, brushStrength() * 0.25, weightBone()!, brushMode(), brushShape())) o.changed.add(v);
        s2 += spacing;
      }
      drag.carry = spacing - (s2 - dist);
      drag.last = [x, y];
    } else if (drag.kind === "attachment") {
      // Snap the attachment's origin, then convert back to slot-bone space.
      const [wx, wy] = snap(drag.startWorld[0] + x - drag.start[0], drag.startWorld[1] + y - drag.start[1], e, () => snapTargets());
      const [lx, ly] = applyM(drag.inv, wx, wy);
      drag.cur = [lx, ly];
      // Preview on a throwaway copy of the document; the real edit is one op on release.
      drag.preview ??= new Skeleton(structuredClone(store.doc));
      const ps = drag.preview;
      ps.textValues = inputDefault;
      const att = ps.getAttachment(ps.slotById_(drag.slotId)!, drag.name);
      if (att && "x" in att) {
        att.x = drag.cur[0];
        att.y = drag.cur[1];
      }
      // Same world offset for the rest of the selection, in each part's own bone space.
      const wdx = wx - drag.startWorld[0];
      const wdy = wy - drag.startWorld[1];
      for (const o of drag.others) {
        o.cur = [o.base[0] + o.inv.a * wdx + o.inv.b * wdy, o.base[1] + o.inv.c * wdx + o.inv.d * wdy];
        const oa = ps.getAttachment(ps.slotById_(o.slotId)!, o.name);
        if (oa && "x" in oa) {
          oa.x = o.cur[0];
          oa.y = o.cur[1];
        }
      }
    } else if (drag.kind === "part") {
      drag.amount = dragAmount(drag.op, drag.pivot, drag.start, [x, y], e.shiftKey);
      drag.preview ??= new Skeleton(structuredClone(store.doc));
      const ps = drag.preview;
      ps.textValues = inputDefault;
      for (const p of drag.parts) {
        const pa = ps.getAttachment(ps.slotById_(p.slotId)!, p.name);
        if (pa) Object.assign(pa, p.att, partProps(p, drag.op, drag.pivot, drag.amount));
      }
      hoverInfo = drag.op === "rotate" ? `rotate ${drag.amount.toFixed(1)}°` : `scale ${(drag.amount * 100).toFixed(0)}%`;
    } else if (drag.kind === "marquee") {
      drag.end = [mx, my];
    } else if (drag.kind === "lasso") {
      const last = drag.pts[drag.pts.length - 1];
      if (Math.hypot(mx - last[0], my - last[1]) >= 3) drag.pts.push([mx, my]);
    } else {
      const b = drag.bone;
      const pw = b.parent ? b.parent.world : { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
      const det = Math.sign(pw.a * pw.d - pw.b * pw.c) || 1;
      // Group: every other selected bone gets the same change (rotation/scale in place, translation in world).
      const groupApply = (fn: (g: { bone: Bone; base: Partial<BoneData>; cur: Partial<BoneData> }, gdet: number, gpw: { a: number; b: number; c: number; d: number; x: number; y: number }) => Partial<BoneData>) => {
        for (const g of drag && drag.kind === "bone" ? (drag.group ?? []) : []) {
          const gpw = g.bone.parent ? g.bone.parent.world : { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
          g.cur = { ...g.cur, ...fn(g, Math.sign(gpw.a * gpw.d - gpw.b * gpw.c) || 1, gpw) };
        }
      };
      if (drag.op === "rotate") {
        const a0 = Math.atan2(drag.start[1] - b.world.y, drag.start[0] - b.world.x);
        const a1 = Math.atan2(y - b.world.y, x - b.world.x);
        let delta = (a1 - a0) * RAD;
        if (e.shiftKey) delta = Math.round(delta / 15) * 15;
        drag.cur = { ...drag.cur, rotation: round2(drag.base.rotation! + delta * det) };
        groupApply((g, gdet) => ({ rotation: round2(g.base.rotation! + delta * gdet) }));
      } else if (drag.op === "translate") {
        const inv = invert(pw);
        const moving = subtree(b);
        // Axis-locked drags (gizmo arrows) keep the other world coordinate fixed.
        const wx = drag.axis === "y" ? drag.startWorld[0] : drag.startWorld[0] + x - drag.start[0];
        const wy = drag.axis === "x" ? drag.startWorld[1] : drag.startWorld[1] + y - drag.start[1];
        let [sx, sy] = snap(wx, wy, e, () => snapTargets(moving));
        if (drag.axis === "x") sy = drag.startWorld[1];
        if (drag.axis === "y") sx = drag.startWorld[0];
        const dx = sx - drag.startWorld[0];
        const dy = sy - drag.startWorld[1];
        drag.cur = { ...drag.cur, x: round2(drag.base.x! + inv.a * dx + inv.b * dy), y: round2(drag.base.y! + inv.c * dx + inv.d * dy) };
        groupApply((g, _gdet, gpw) => {
          const gi = invert(gpw);
          return { x: round2(g.base.x! + gi.a * dx + gi.b * dy), y: round2(g.base.y! + gi.c * dx + gi.d * dy) };
        });
      } else {
        const d0 = Math.hypot(drag.start[0] - b.world.x, drag.start[1] - b.world.y) || 1;
        const d1 = Math.hypot(x - b.world.x, y - b.world.y);
        const k = d1 / d0;
        // Gizmo: the X handle scales along the bone, Y across it, the centre square uniformly; Shift is uniform too.
        const both = e.shiftKey || drag.uniform;
        const onlyY = drag.axis === "y" && !both;
        const pick = (bs: Partial<BoneData>) =>
          both ? { scaleX: round2(bs.scaleX! * k), scaleY: round2(bs.scaleY! * k) } : onlyY ? { scaleY: round2(bs.scaleY! * k) } : { scaleX: round2(bs.scaleX! * k) };
        drag.cur = { ...drag.cur, ...pick(drag.base) };
        groupApply((g) => pick(g.base));
      }
    }
  }

  function onUp(e: PointerEvent) {
    const [mx, my] = local(e);
    let [x, y] = toSkeleton(mx, my);
    const toggle = deferredToggle;
    deferredToggle = null;
    if (toggle && Math.hypot(mx - toggle.at[0], my - toggle.at[1]) < 4) {
      // A Shift-click (no drag) on something already selected: take it out of the selection.
      drag = null;
      if (toggle.kind === "slot") toggleInSelection("slot", toggle.id, { shiftKey: true, ctrlKey: false, metaKey: false });
      else {
        const cur = new Set(multiBones().length ? multiBones() : selectedBoneId() ? [selectedBoneId()!] : []);
        cur.delete(toggle.id);
        setMultiBones(cur.size > 1 ? [...cur] : []);
        const first = [...cur][0];
        setSelection(first ? { kind: "bone", id: first } : null);
      }
      return;
    }
    if (zdrag) {
      const z = zdrag;
      zdrag = null;
      if (zl) zMove(zl, z.from, zDropIndex(zl, zl.columns[z.from].x + (x - z.startX)));
      return;
    }
    if (running() && drag?.kind !== "pan") smInstance()?.pointer("up", x, y);
    const d = drag;
    drag = null;
    snapLines = [];
    if (!d && penUp()) return;
    if (!d) return;
    if (d.kind === "pose") {
      const changed = d.chain.filter((b) => Math.abs(d.cur.get(b)! - d.base.get(b)!) > 1e-6);
      if (changed.length)
        transaction(changed.length > 1 ? `Pose ${changed.length} bones` : "Pose bone", () => {
          for (const b of changed) commitBone(b.data.id, { rotation: d.cur.get(b)! });
        });
      return;
    }
    if (d.kind === "guide") {
      const overRuler = d.guide.axis === "x" ? mx < RULER : my < RULER;
      if (overRuler) {
        if (!d.isNew) removeGuide(d.guide.id);
      } else upsertGuide(d.guide);
      return;
    }
    if (d.kind === "create") {
      [x, y] = d.end;
      const [sx, sy] = d.start;
      const len = Math.hypot(x - sx, y - sy);
      const pw = d.parent?.world ?? { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
      const [lx, ly] = applyM(invert(pw), sx, sy);
      const parentRot = Math.atan2(pw.c, pw.a) * RAD;
      const worldRot = len > 2 ? Math.atan2(y - sy, x - sx) * RAD : 0;
      const res = apply("addBone", {
        parent: d.parent?.data.id ?? null,
        x: round2(lx),
        y: round2(ly),
        rotation: round2(worldRot - parentRot),
        length: round2(len > 2 ? len / Math.hypot(pw.a, pw.c) : 0),
      }) as { id: string } | undefined;
      if (res) setSelection({ kind: "bone", id: res.id });
    } else if (d.kind === "lasso") {
      const xs = d.pts.map((p) => p[0]);
      const ys = d.pts.map((p) => p[1]);
      if (d.pts.length < 3 || (Math.max(...xs) - Math.min(...xs) < 4 && Math.max(...ys) - Math.min(...ys) < 4)) return d.click();
      const loop = d.pts.flat();
      const world = meshVerts(d.t);
      const inside: number[] = [];
      for (let i = 0; i < world.length / 2; i++) if (pointInPolygon(skToScreenX(world[i * 2]), skToScreenY(world[i * 2 + 1]), loop)) inside.push(i);
      const prev = meshSel();
      setMeshSel(d.mode === "add" ? [...new Set([...prev, ...inside])] : d.mode === "remove" ? prev.filter((i) => !inside.includes(i)) : inside);
    } else if (d.kind === "marquee") {
      const [x0, x1] = [Math.min(d.start[0], d.end[0]), Math.max(d.start[0], d.end[0])];
      const [y0, y1] = [Math.min(d.start[1], d.end[1]), Math.max(d.start[1], d.end[1])];
      if (x1 - x0 < 3 && y1 - y0 < 3) {
        // A click on empty space (not a drag): clear the selection.
        if (d.mode === "replace") {
          setMultiBones([]);
          setSelection(null);
        }
        return;
      }
      const inside = (sk?.bones ?? [])
        .filter((b) => {
          const sx = skToScreenX(b.world.x);
          const sy = skToScreenY(b.world.y);
          return sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1;
        })
        .map((b) => b.data.id);
      const prev = new Set(multiBones().length ? multiBones() : selectedBoneId() ? [selectedBoneId()!] : []);
      const next = d.mode === "add" ? new Set([...prev, ...inside]) : d.mode === "remove" ? new Set([...prev].filter((id) => !inside.includes(id))) : new Set(inside);
      const ids = [...next];
      setMultiBones(ids.length > 1 ? ids : []);
      setSelection(ids.length ? { kind: "bone", id: ids.includes(selectedBoneId() ?? "") ? selectedBoneId()! : ids[0] } : null);
    } else if (d.kind === "bone") {
      const diff = (cur: Partial<BoneData>, base: Partial<BoneData>) => {
        const changed: Record<string, number> = {};
        for (const k of Object.keys(cur) as (keyof BoneData)[]) if (cur[k] !== base[k]) changed[k] = cur[k] as number;
        return changed;
      };
      const all = [
        { id: d.bone.data.id, changed: diff(d.cur, d.base) },
        ...(d.group ?? []).map((g) => ({ id: g.bone.data.id, changed: diff(g.cur, g.base) })),
        ...(d.comp ?? []).map((c) => ({ id: c.bone.data.id, changed: diff(c.cur, c.base) })),
      ].filter((c) => Object.keys(c.changed).length);
      if (all.length === 1) commitBone(all[0].id, all[0].changed);
      else if (all.length > 1) transaction(`move ${all.length} bones`, () => all.forEach((c) => commitBone(c.id, c.changed)));
    } else if (d.kind === "vertex") {
      const changed = [...d.moved].some(([i, [mx2, my2]]) => mx2 !== d.base.get(i)?.[0] || my2 !== d.base.get(i)?.[1]);
      if (changed && d.ffd?.offsets) keyDeform(d.t, d.ffd.offsets);
      else if (changed && !d.ffd) moveVertices(d.t, d.moved, meshWarp());
    } else if (d.kind === "paint") {
      const others = d.others.filter((o) => o.changed.size);
      if (!others.length) commitWeights(d.t, d.table, d.changed);
      else
        transaction(`paint weights on ${others.length + 1} meshes`, () => {
          commitWeights(d.t, d.table, d.changed);
          for (const o of others) commitWeights(o.t, o.table, o.changed);
        });
    } else if (d.kind === "part") {
      const changed = d.op === "rotate" ? Math.abs(d.amount) > 1e-6 : Math.abs(d.amount - 1) > 1e-6;
      if (changed) {
        const verb = d.op === "rotate" ? "Rotate" : "Scale";
        transaction(d.parts.length > 1 ? `${verb} ${d.parts.length} parts` : `${verb} part`, () => {
          for (const p of d.parts) {
            const props = partProps(p, d.op, d.pivot, d.amount);
            if (Object.keys(props).length) apply("updateAttachment", { slot: p.slotId, attachment: p.name, ...ownerSkinArg(p.slotId, p.name), props });
          }
        });
      }
    } else if (d.kind === "attachment") {
      if (d.cur[0] !== d.base[0] || d.cur[1] !== d.base[1]) {
        if (!d.others.length) commitAttachmentMove(d.slotId, d.name, round2(d.cur[0]), round2(d.cur[1]));
        else
          transaction(`Move ${d.others.length + 1} parts`, () => {
            commitAttachmentMove(d.slotId, d.name, round2(d.cur[0]), round2(d.cur[1]));
            for (const o of d.others) commitAttachmentMove(o.slotId, o.name, round2(o.cur[0]), round2(o.cur[1]));
          });
      }
    }
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const [mx, my] = local(e);
    zoomBy(Math.exp(-e.deltaY * 0.0015), mx, my);
  }

  /** Zoom by `k` around a point in canvas px (default: the centre). */
  const zoomBy = (k: number, mx = wrap.clientWidth / 2, my = wrap.clientHeight / 2) => {
    const z = Math.min(20, Math.max(0.05, view.zoom * k));
    view.x = mx - ((mx - view.x) * z) / view.zoom;
    view.y = my - ((my - view.y) * z) / view.zoom;
    view.zoom = z;
  };
  /**
   * Frame the selection: every selected bone (to its tip) with the parts on it, or every selected part, zoomed to fit
   * with a margin (capped at 4×; a lone point keeps the zoom). Nothing selected: fit the artboard.
   */
  const focusSelection = () => {
    const s = ensureSkeleton();
    pose(s, 0);
    const xs: number[] = [];
    const ys: number[] = [];
    const add = (x: number, y: number) => {
      xs.push(x);
      ys.push(y);
    };
    const addSlot = (slot: Slot) => {
      if (slotOpacity(slot.data.id) <= 0) return;
      const poly = partShape(s, slot);
      if (poly) for (let i = 0; i + 1 < poly.length; i += 2) add(poly[i], poly[i + 1]);
    };
    const boneIds = new Set(selectedBoneIds());
    for (const id of boneIds) {
      const b = s.boneById_(id);
      if (!b) continue;
      add(b.world.x, b.world.y);
      add(b.world.x + b.world.a * b.data.length, b.world.y + b.world.c * b.data.length);
    }
    for (const slot of s.slots) if (boneIds.has(slot.data.bone)) addSlot(slot);
    for (const id of selectedSlotIds()) {
      const slot = s.slotById_(id);
      if (slot) addSlot(slot);
    }
    if (!xs.length) {
      fit();
      return;
    }
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    // Turned view: fit the box as it lies on screen.
    const t = (viewRotation() * Math.PI) / 180;
    const bw = Math.abs(Math.cos(t)) * (x1 - x0) + Math.abs(Math.sin(t)) * (y1 - y0);
    const bh = Math.abs(Math.sin(t)) * (x1 - x0) + Math.abs(Math.cos(t)) * (y1 - y0);
    const zoom = bw < 1 && bh < 1 ? Math.max(view.zoom, 1) : Math.max(0.05, Math.min(4, (w * 0.8) / Math.max(bw, 1), (h * 0.8) / Math.max(bh, 1)));
    const d = store.doc;
    view.zoom = zoom;
    view.x = w / 2 - ((x0 + x1) / 2 + d.originX) * zoom;
    view.y = h / 2 - (d.originY - (y0 + y1) / 2) * zoom;
  };

  // Space held = pan with the mouse (a gesture, not a registry shortcut; Space alone still plays the timeline).
  let spaceDown = false;
  const kd = (e: KeyboardEvent) => {
    if (e.code === "Space" && !isTypingTarget(e.target as HTMLElement)) spaceDown = true;
    setAddKey(e.ctrlKey || e.metaKey);
  };
  const ku = (e: KeyboardEvent) => {
    if (e.code === "Space") spaceDown = false;
    setAddKey(e.ctrlKey || e.metaKey);
  };
  const blur = () => {
    spaceDown = false;
    setAddKey(false);
  };

  onMount(() => {
    setImageReadyCallback(() => {});
    raf = requestAnimationFrame(frame);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", blur);
    const off = [
      shortcuts.bind("view.fit", fit),
      shortcuts.bind("view.focus", focusSelection),
      shortcuts.bind("view.zoomIn", () => zoomBy(1.25)),
      shortcuts.bind("view.zoomOut", () => zoomBy(1 / 1.25)),
      shortcuts.bind("view.zoom100", () => zoomBy(1 / view.zoom)),
      shortcuts.bind("view.rotateLeft", () => rotateView(-ROTATE_STEP)),
      shortcuts.bind("view.rotateRight", () => rotateView(ROTATE_STEP)),
      shortcuts.bind("view.flip", () => setViewFlipped((f) => !f)),
      shortcuts.bind("view.resetOrientation", resetViewOrientation),
    ];
    onCleanup(() => off.forEach((f) => f()));
  });
  onCleanup(() => {
    cancelAnimationFrame(raf);
    window.removeEventListener("keydown", kd);
    window.removeEventListener("keyup", ku);
    window.removeEventListener("blur", blur);
  });

  createEffect(on(selection, () => setMeshSel([]), { defer: true }));
  createEffect(
    on(fileName, () => {
      savedCam = "";
      if (fitted && !restoreCamera()) fit();
    }, { defer: true }),
  );
  createEffect(
    on([tool, () => meshTarget()?.slotBone], ([t, slotBone]) => {
      if (t !== "mesh" && t !== "weights") return;
      // Weights are setup data; the Mesh tool stays in Animate mode for free-form deformation.
      if (t === "weights" && mode() !== "setup") {
        setMode("setup");
        setPlaying(false);
      }
      const wb = weightBone();
      if (slotBone && (!wb || !store.doc.skeleton.bones.some((b) => b.id === wb))) setWeightBone(slotBone);
    }),
  );

  // (Re)start the state machine when "running" toggles on or the chosen machine changes.
  createEffect(
    on([running, () => currentStateMachine()?.id], ([isRunning]) => {
      if (isRunning) {
        ensureSkeleton();
        setEventLog([]);
        if (!currentStateMachine()) {
          toast("Create a state machine first", "error");
          setRunning(false);
        } else startStateMachine();
      } else {
        smInstance()?.dispose();
        setSmInstance(null);
      }
    }),
  );

  return (
    <div class="viewport" classList={{ "with-rulers": viewAids().rulers }} ref={wrap}>
      <canvas
        ref={canvas}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerLeave={() => {
          hoverPick = null;
          if (hoverVertex() !== -1 && !drag) setHoverVertex(-1);
        }}
        onPointerUp={onUp}
        onWheel={onWheel}
        onContextMenu={(e) => e.preventDefault()}
        style={{ cursor: running() ? "pointer" : (cursorHint() ?? meshCursor() ?? (tool() === "bone" || tool() === "weights" || tool() === "pen" ? "crosshair" : "default")) }}
      />
      <Show when={meshToolOn()}>
        <MeshPanel />
      </Show>
      <Show when={tool() === "pen" && !running()}>
        <PenPanel />
      </Show>
      <div class="view-bar" style={{ display: view3d() ? "none" : undefined }} onPointerDown={(e) => e.stopPropagation()}>
        <div class="seg">
          <button classList={{ active: viewAids().grid }} aria-pressed={viewAids().grid} title={tip("Grid", "view.grid")} onClick={() => toggleViewAid("grid")}>
            <Icon name="grid" />
          </button>
          <button classList={{ active: viewAids().rulers }} aria-pressed={viewAids().rulers} title={`${tip("Rulers and guides", "view.rulers")}. Drag from a ruler to add a guide; drag it back to remove.`} onClick={() => toggleViewAid("rulers")}>
            <Icon name="ruler" />
          </button>
          <button classList={{ active: viewAids().snap }} aria-pressed={viewAids().snap} title="Snapping (hold Ctrl/⌘ while dragging to bypass)" onClick={() => toggleViewAid("snap")}>
            <Icon name="magnet" />
          </button>
          <button classList={{ active: aidsOpen() }} aria-expanded={aidsOpen()} title="Grid and snapping options" onClick={() => setAidsOpen(!aidsOpen())}>
            <Icon name="chevronDown" size={12} />
          </button>
        </div>
        <button
          class="bg-toggle"
          aria-pressed={!!doc().background}
          title={doc().background ? `Background ${doc().background}: click for a transparent background (checkerboard). Change the colour in the Inspector.` : "Transparent background: click to turn the background colour on"}
          onClick={toggleBackground}
        >
          <span class="bg-swatch" classList={{ none: !doc().background }} style={doc().background ? { background: doc().background! } : {}} />
          BG
        </button>
        <Show when={tool() === "pose"}>
          <label class="pose-chain" title="Pose tool: how many bones bend when you drag one (the dragged bone and its parents). Shift-drag moves only the grabbed bone.">
            Chain
            <select value={String(poseChain())} onChange={(e) => setPoseChain(Number(e.currentTarget.value))}>
              <For each={[1, 2, 3, 4, 5]}>{(n) => <option value={n} selected={poseChain() === n}>{n}</option>}</For>
              <option value="99" selected={poseChain() === 99}>to root</option>
            </select>
          </label>
        </Show>
        <Show when={aidsOpen()}>
          <div class="aids-pop" role="dialog" aria-label="Grid and snapping options">
            <label class="field">
              <span>Grid size</span>
              <input type="number" min="1" max="1000" value={viewAids().gridSize} onChange={(e) => setViewAid("gridSize", Number(e.currentTarget.value))} />
            </label>
            <div class="muted small">Show</div>
            <label class="check" title="Shows what is transparent: the stage, and the artboard when its background is transparent">
              <input type="checkbox" checked={viewAids().checker} onChange={(e) => setViewAid("checker", e.currentTarget.checked)} /> Checkerboard
            </label>
            <label class="check" title={`One line per artboard pixel, shown from ${PIXEL_GRID_MIN_ZOOM * 100}% zoom (pixel art)`}>
              <input type="checkbox" checked={viewAids().pixelGrid} onChange={(e) => setViewAid("pixelGrid", e.currentTarget.checked)} /> Pixel grid
            </label>
            <label class="check" title="Project setting, saved in the file and used by every runtime: off draws images with hard pixel edges when scaled (pixel art)">
              <input type="checkbox" checked={doc().textureFilter !== "nearest"} onChange={(e) => apply("setDocument", { textureFilter: e.currentTarget.checked ? "linear" : "nearest" })} /> Smooth images
            </label>
            <label class="check" title="Lines through the skeleton origin (x = 0, y = 0)">
              <input type="checkbox" checked={viewAids().origin} onChange={(e) => setViewAid("origin", e.currentTarget.checked)} /> Origin lines
            </label>
            <div class="muted small">Snap to</div>
            <label class="check"><input type="checkbox" checked={viewAids().snapArtboard} onChange={(e) => setViewAid("snapArtboard", e.currentTarget.checked)} /> Artboard centre, edges, origin</label>
            <label class="check"><input type="checkbox" checked={viewAids().snapGuides} onChange={(e) => setViewAid("snapGuides", e.currentTarget.checked)} /> Guides</label>
            <label class="check"><input type="checkbox" checked={viewAids().snapGrid} onChange={(e) => setViewAid("snapGrid", e.currentTarget.checked)} /> Grid (when shown)</label>
            <label class="check"><input type="checkbox" checked={viewAids().snapBones} onChange={(e) => setViewAid("snapBones", e.currentTarget.checked)} /> Bone joints and vertices</label>
            <div class="btn-row">
              <button disabled={!guides().length} onClick={() => clearGuides()}>
                Clear {guides().length || ""} guide{guides().length === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        </Show>
        <span class="bar-sep" />
        <button classList={{ active: onionSkin() }} disabled={mode() !== "animate"} title={tip("Onion skin: show ghost poses before (red) and after (green) the current frame, or a pose of another animation (blue) (Animate mode)", "view.onion")} onClick={() => setOnionSkin(!onionSkin())}>
          Onion
        </button>
        <button classList={{ active: motionPaths() }} disabled={mode() !== "animate"} title={tip("Motion paths: draw the path the selected bones take over the animation; bigger dots are keys (Animate mode)", "view.motionPaths")} onClick={() => setMotionPaths(!motionPaths())}>
          Paths
        </button>
        <Show when={onionSkin() && mode() === "animate"}>
          <label class="check" title="Ghost this animation's frames before and after the playhead, or a pose of another animation (blue), to line up a transition">
            from
            <select class="tiny" value={onionFrom() && onionFrom() !== currentAnimation()?.id ? onionFrom()! : ""} onChange={(e) => setOnionFrom(e.currentTarget.value || null)}>
              <option value="">this</option>
              <For each={store.doc.animations.filter((a) => a.id !== currentAnimation()?.id)}>{(a) => <option value={a.id}>{a.name}</option>}</For>
            </select>
          </label>
        </Show>
        <Show when={onionSkin() && mode() === "animate" && onionFrom() && onionFrom() !== currentAnimation()?.id}>
          <label class="check" title="Which pose of the other animation to ghost">
            at
            <select class="tiny" value={onionAt()} onChange={(e) => setOnionAt(e.currentTarget.value as "same" | "start" | "end")}>
              <option value="end">its end</option>
              <option value="start">its start</option>
              <option value="same">same time</option>
            </select>
          </label>
        </Show>
        <Show when={onionSkin() && mode() === "animate" && !(onionFrom() && onionFrom() !== currentAnimation()?.id)}>
          <label class="check" title="Ghosts on each side">
            ±
            <input class="tiny" type="number" min="1" max="6" value={onionCount()} onChange={(e) => setOnionCount(clampInt(e.currentTarget.value, 1, 6))} />
          </label>
          <label class="check" title="Frames between ghosts">
            every
            <input class="tiny" type="number" min="1" max="30" value={onionStep()} onChange={(e) => setOnionStep(clampInt(e.currentTarget.value, 1, 30))} />
            fr
          </label>
        </Show>
        <button onClick={fit} title={tip("Fit artboard", "view.fit")}>
          <Icon name="fit" />
        </button>
      </div>
      <Show when={view3d()}>
        <View3D />
      </Show>
      <div class="viewport-hint" style={{ display: view3d() ? "none" : undefined }}>
        {running()
          ? <><Icon name="play" size={10} fill /> Running state machine — interact with the artboard</>
          : `${mode() === "animate" ? `ANIMATE${currentAnimation() ? ` · ${currentAnimation()!.name} @ ${time().toFixed(2)}s` : " · no animation"}` : `SETUP${grabTarget() === "part" ? " · PARTS" : ""}`}${activeSkin() ? ` · SKIN ${activeSkin()!.name}` : ""} · ${toolHint()} · ${kbd("help.palette")}: all commands`}
      </div>
    </div>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Attachments the move tool can drag (an offset on their bone); meshes move by their vertices instead. */
export function movableAttachment(a: Attachment): a is Extract<Attachment, { type: "region" | "sequence" | "shape" | "point" | "text" }> {
  return a.type === "region" || a.type === "sequence" || a.type === "shape" || a.type === "point" || a.type === "text";
}
const fmtRuler = (n: number) => String(Math.round(n * 100) / 100);
const clampInt = (v: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v) || lo)));

/** Floating panel for the mesh and weights tools. */
/** Weights panel extras: Direct per-bone weights for selected vertices, and Smooth / Auto / Prune. */
function WeightTools() {
  const target = () => (doc(), meshTarget());
  const verts = () => {
    const t = target();
    if (!t) return [];
    const sel = meshSel();
    return sel.length ? sel : Array.from({ length: t.att.vertices.length / 2 }, (_, i) => i);
  };
  const rows = () => {
    const t = target();
    if (!t || !meshSel().length) return [];
    const list = averageWeights(weightTable(t), meshSel());
    const wb = weightBone();
    if (wb && !list.some((r) => r.bone === wb)) list.push({ bone: wb, w: 0 });
    return list;
  };
  const boneName = (id: string) => doc().skeleton.bones.find((b) => b.id === id)?.name ?? id;
  const run = (fn: (table: WeightTable, t: MeshTarget) => number[]) => {
    const t = target();
    if (!t) return;
    const table = weightTable(t);
    const changed = fn(table, t);
    if (changed.length) commitWeights(t, table, changed);
  };
  const usedBones = (t: MeshTarget) => {
    const set = new Set<string>();
    for (const m of weightTable(t)) for (const b of m.keys()) set.add(b);
    const wb = weightBone();
    if (wb) set.add(wb);
    return [...set];
  };
  const scope = () => (meshSel().length ? `${meshSel().length} selected` : "all vertices");
  const isLocked = (id: string) => lockedBones().includes(id);
  /** Each bone's average weight on the selected vertices (empty without a selection). */
  const selShare = () => {
    const t = target();
    if (!t || !meshSel().length) return new Map<string, number>();
    return new Map(averageWeights(weightTable(t), meshSel()).map((r) => [r.bone, r.w] as [string, number]));
  };
  const meshBones = () => {
    const t = target();
    return t ? usedBones(t) : [];
  };
  const swap = async () => {
    const t = target();
    if (!t) return;
    const used = usedBones(t);
    // The mesh's bones plus the bone picked for painting (pick any bone there to hand weights to a new one).
    const options = used.map((id) => ({ value: id, label: boneName(id), description: weightBone() === id && !(t.att.weights ?? []).some((v) => v.some((i) => i.bone === id)) ? "no weight here yet" : undefined }));
    if (options.length < 2) return toast("Pick a second bone in “Bone” below first: Swap trades weights between two bones", "error");
    const from = weightBone() ?? used[0];
    const r = await askForm({
      title: "Swap weights",
      message: `Give one bone's weights to the other and the other way round (${scope()}). Handy after mirroring or binding the wrong bone.`,
      fields: [
        { key: "from", label: "Bone", type: "choice", value: from, options },
        { key: "to", label: "Swap with", type: "choice", value: used.find((b) => b !== from) ?? options.find((o) => o.value !== from)?.value, options },
      ],
      confirmLabel: "Swap",
    });
    if (!r) return;
    if (r.from === r.to) return toast("Pick two different bones to swap", "error");
    const res = apply("swapWeights", { slot: t.slotId, attachment: t.name, from: r.from, to: r.to, ...(meshSel().length ? { vertices: meshSel() } : {}) }) as { vertices: number } | undefined;
    if (res && !res.vertices) toast("Neither bone has weight on those vertices", "info");
  };
  return (
    <>
      <div class="weight-view-toggles" title="How the weights are shown on the mesh">
        <label class="check" title="A pie on each vertex: every bone's share, in the bones' colours">
          <input type="checkbox" checked={weightView().pies} onChange={(e) => setWeightView({ pies: e.currentTarget.checked })} /> Pies
        </label>
        <label class="check" title="Tint the mesh with every bone's colour blended by the weights; off: the painted bone's weights as a heat map (blue 0 → red 1)">
          <input type="checkbox" checked={weightView().overlay} onChange={(e) => setWeightView({ overlay: e.currentTarget.checked })} /> Overlay
        </label>
        <label class="check" title="Pies only on the selected vertices">
          <input type="checkbox" checked={weightView().selectedOnly} onChange={(e) => setWeightView({ selectedOnly: e.currentTarget.checked })} /> Selected
        </label>
      </div>
      <div class="muted small" title="Locked bones keep their weights while you paint, smooth, prune or auto-weight; the other bones renormalise around them">
        Bones on this mesh · colour: click to paint it · <Icon name="lock" size={11} /> locks{meshSel().length ? ` · % of the ${meshSel().length} selected` : ""}
      </div>
      <div class="lock-list">
        <For each={meshBones()}>
          {(b) => (
            <span class="weight-bone" classList={{ picked: weightBone() === b }}>
              <button
                class="bone-swatch"
                style={{ background: css(boneColor(doc().skeleton.bones.findIndex((x) => x.id === b))) }}
                title={`Paint ${boneName(b)}`}
                onClick={() => setWeightBone(b)}
              />
              <button
                class="lock-chip"
                classList={{ unlocked: !isLocked(b), picked: weightBone() === b }}
                title={`${isLocked(b) ? "Unlock" : "Lock"} ${boneName(b)}${weightBone() === b ? " (the bone being painted)" : ""}`}
                onClick={() => toggleLockedBone(b)}
              >
                <Icon name={isLocked(b) ? "lock" : "unlock"} size={12} /> {boneName(b)}
                <Show when={selShare().has(b)}>
                  <span class="weight-pct">{Math.round((selShare().get(b) ?? 0) * 100)}%</span>
                </Show>
              </button>
            </span>
          )}
        </For>
        <Show when={lockedBones().length}>
          <button class="lock-chip unlocked" title="Unlock every bone" onClick={() => setLockedBones([])}>
            unlock all
          </button>
        </Show>
      </div>
      <Show when={weightBone() && isLocked(weightBone()!)}>
        <div class="hint warn">The bone you are painting is locked: unlock it to change its weights.</div>
      </Show>
      <Show when={weightMode() === "direct"}>
        <Show when={meshSel().length} fallback={<div class="hint">Click vertices to select them (shift-click adds or removes), then set each bone's weight below.</div>}>
          <div class="muted small">{meshSel().length} vertices · average weights</div>
          <For each={rows()}>
            {(r) => (
              <label class="field weight-row" title={`Set ${boneName(r.bone)} on the selected vertices; the other unlocked bones share the rest`}>
                <span>
                  <button class="lock-btn" classList={{ on: isLocked(r.bone) }} title={isLocked(r.bone) ? "Locked: keeps its weight. Click to unlock" : "Lock: keep this bone's weight while changing the others"} onClick={(e) => { e.preventDefault(); toggleLockedBone(r.bone); }}>
                    <Icon name={isLocked(r.bone) ? "lock" : "unlock"} size={12} />
                  </button>
                  {boneName(r.bone)}
                </span>
                <input type="range" min="0" max="100" step="1" disabled={isLocked(r.bone)} value={Math.round(r.w * 100)} onChange={(e) => run((table) => setBoneWeight(table, meshSel(), r.bone, Number(e.currentTarget.value) / 100))} />
                <span class="num">{Math.round(r.w * 100)}%</span>
              </label>
            )}
          </For>
        </Show>
      </Show>
      <div class="btn-row">
        <button title={`Smooth: blend each vertex's weights toward its neighbours (${scope()})`} onClick={() => run((table, t) => smoothWeights(table, verts(), t.att.triangles, 0.5))}>
          Smooth
        </button>
        <button
          title={`Auto: recompute from the nearest bones the mesh already uses, plus the picked bone (${scope()})`}
          onClick={() =>
            run((table, t) => {
              const bones = usedBones(t);
              if (bones.length < 2) {
                toast("Auto needs at least two bones: pick another bone (or bind bones in the Inspector) first", "error");
                return [];
              }
              return autoWeightsFor(table, verts(), setupVertices(t), bones);
            })
          }
        >
          Auto
        </button>
        <button title={`Prune: drop influences under 5% and keep at most 4 per vertex (${scope()})`} onClick={() => run((table) => pruneWeights(table, verts(), 0.05, 4))}>
          Prune
        </button>
        <button title={`Swap two bones' weights (${scope()})`} onClick={() => void swap()}>
          Swap…
        </button>
      </div>
      <AutoReachField />
    </>
  );
}

/** Skeleton posed at the playhead for the vertex fields (kept per document revision, re-posed on demand). */
let vfSkel: { rev: number; sk: Skeleton } | null = null;
/**
 * Where the selected vertices are (skeleton space): the vertex itself, or the centre of several. Posed with the
 * current deform when animating. Tracks edits, the playhead and the selection, so the fields follow drags and undo.
 */
function selectedVertexPos(t: MeshTarget): [number, number] | null {
  const sel = meshSel();
  const r = rev();
  const at = time();
  if (!sel.length) return null;
  let w: number[];
  const anim = currentAnimation();
  if (mode() === "animate" && anim) {
    if (!vfSkel || vfSkel.rev !== r) vfSkel = { rev: r, sk: new Skeleton(store.doc) };
    const sk = vfSkel.sk;
    sk.setToSetupPose();
    applyAnimation(sk, anim, at);
    sk.updateWorldTransform();
    w = posedVertices(sk, t);
  } else w = setupVertices(t);
  let x = 0;
  let y = 0;
  for (const i of sel) {
    x += w[i * 2];
    y += w[i * 2 + 1];
  }
  return [round2(x / sel.length), round2(y / sel.length)];
}
/** Typed vertex position: moves the selection by the difference, like the arrow keys (a deform key when animating). */
function moveSelectedVerticesTo(t: MeshTarget, axis: 0 | 1, v: number) {
  const cur = selectedVertexPos(t);
  if (!cur || !Number.isFinite(v)) return;
  const d = v - cur[axis];
  if (Math.abs(d) < 1e-9) return;
  const [dx, dy] = axis === 0 ? [d, 0] : [0, d];
  if (mode() !== "animate") return void nudgeSelected(dx, dy);
  const sk = viewportApi.skeleton?.();
  if (t.att.linked) return void toast("This linked mesh takes its deform from its parent: select the parent mesh to deform it", "info");
  if (sk) nudgeDeform(sk, t, meshSel(), dx, dy);
}

function MeshPanel() {
  const target = () => (doc(), meshTarget());
  const influences = () => {
    const t = target();
    const v = hoverVertex();
    if (!t || v < 0 || v >= t.att.vertices.length / 2) return null;
    const list = t.att.weights ? t.att.weights[v].map((i) => [i.bone, i.weight] as const) : [[t.slotBone, 1] as const];
    const name = (id: string) => doc().skeleton.bones.find((b) => b.id === id)?.name ?? id;
    return { v, list: [...list].sort((a, b) => b[1] - a[1]).map(([b, w]) => ({ bone: name(b), w })) };
  };
  return (
    <div class="mesh-panel" onPointerDown={(e) => e.stopPropagation()}>
      <Show when={target()} fallback={<div class="muted">Click a mesh attachment to edit it.</div>}>
        {(t) => (
          <>
            <div class="mesh-title">
              {tool() === "mesh" ? "Mesh" : "Weights"} · <b>{t().name}</b> · {t().att.vertices.length / 2} vertices ({t().att.hull} hull)
              {t().att.weights ? " · weighted" : ""}
            </div>
            <Show when={t().att.linked}>
              <div class="hint warn"><Icon name="link" size={12} /> Linked to “{t().att.linked!.mesh}”: its vertices and weights come from there, so select and edit that mesh (or unlink this one in the Inspector).</div>
            </Show>
            <Show when={tool() === "mesh"}>
              <Show
                when={mode() === "animate"}
                fallback={<div class="hint">Click a vertex to select (shift: add, Ctrl/⌘+A: all), drag or arrow keys to move, Ctrl/⌘-click to add (outside the hull extends the outline), Delete removes, Esc deselects.</div>}
              >
                <div class="hint">
                  <b>Deform (Animate mode):</b> dragging vertices or the arrow keys key a deform at {time().toFixed(2)}s, so the image stretches, squashes or bends over time. Delete puts the selected vertices back in this key. Add or remove vertices in Setup mode.
                </div>
              </Show>
              <Show when={selectedVertexPos(t())}>
                {(pos) => (
                  <div class="btn-row" title={meshSel().length > 1 ? "Centre of the selected vertices (skeleton space); typing moves them all" : "Position of the selected vertex (skeleton space)"}>
                    <span class="muted small">{meshSel().length > 1 ? `${meshSel().length} vertices, centre` : "Vertex"}</span>
                    <NumberField label="X" value={pos()[0]} onCommit={(v) => moveSelectedVerticesTo(t(), 0, v)} />
                    <NumberField label="Y" value={pos()[1]} onCommit={(v) => moveSelectedVerticesTo(t(), 1, v)} />
                  </div>
                )}
              </Show>
              <label class="check" title="Dragging vertices also pulls nearby unselected vertices, less the further away they are">
                <input type="checkbox" checked={softSelect()} onChange={(e) => setSoftSelect(e.currentTarget.checked)} /> Soft selection
              </label>
              <Show when={softSelect()}>
                <label class="field">
                  <span>Size</span>
                  <input type="range" min="10" max="300" value={softRadius()} onInput={(e) => setSoftRadius(Number(e.currentTarget.value))} />
                  <span class="num">{softRadius()}px</span>
                </label>
                <label class="field" title="How far the pulled vertices follow the dragged ones">
                  <span>Strength</span>
                  <input type="range" min="0.05" max="1" step="0.05" value={softStrength()} onInput={(e) => setSoftStrength(Number(e.currentTarget.value))} />
                  <span class="num">{Math.round(softStrength() * 100)}%</span>
                </label>
                <ShapeField value={softShape()} onChange={setSoftShape} title="How the pull fades from the selection to the edge of the soft area" />
              </Show>
              <Show when={mode() !== "animate"}>
                <div class="btn-row">
                  <label class="check" title="Moving vertices keeps their image coordinates, so the image stretches">
                    <input type="checkbox" checked={meshWarp()} onChange={(e) => setMeshWarp(e.currentTarget.checked)} /> Warp image
                  </label>
                  <button class="danger" disabled={!meshSel().length} onClick={() => deleteSelectedVertices()}>
                    Delete {meshSel().length || ""}
                  </button>
                </div>
                <Show when={meshSel().length > 1}>
                  <div class="btn-row" title="Rotate or scale the selected vertices about their centre">
                    <span class="muted small">Selected</span>
                    <button title="Rotate 15° counter-clockwise" onClick={() => transformSelected(15, 1)}>↺ 15°</button>
                    <button title="Rotate 15° clockwise" onClick={() => transformSelected(-15, 1)}>↻ 15°</button>
                    <button title="Scale up 10%" onClick={() => transformSelected(0, 1.1)}>+10%</button>
                    <button title="Scale down 10%" onClick={() => transformSelected(0, 1 / 1.1)}>−10%</button>
                  </div>
                  <div class="btn-row">
                    <NumberField label="Rotate°" value={0} onCommit={(v) => v && transformSelected(v, 1)} />
                    <NumberField label="Scale %" value={100} onCommit={(v) => v > 0 && v !== 100 && transformSelected(0, v / 100)} />
                  </div>
                </Show>
                <div class="btn-row" title="Mirror across the middle of the image: Ctrl/⌘-click adds each vertex twice, and the buttons add mirrored copies of the selected vertices">
                  <span class="muted small">Mirror</span>
                  <select value={meshMirrorAdd()} onChange={(e) => setMeshMirrorAdd(e.currentTarget.value as "" | "x" | "y")}>
                    <option value="">New vertices: off</option>
                    <option value="x">New vertices: left ↔ right</option>
                    <option value="y">New vertices: top ↔ bottom</option>
                  </select>
                  <button disabled={!meshSel().length} title="Add a copy of each selected vertex mirrored left ↔ right" onClick={() => mirrorSelectedVertices("x")}>Copy ↔</button>
                  <button disabled={!meshSel().length} title="Add a copy of each selected vertex mirrored top ↔ bottom" onClick={() => mirrorSelectedVertices("y")}>Copy ↕</button>
                </div>
                <MeshShapeRow t={t()} />
              </Show>
            </Show>
            <Show when={tool() === "weights"}>
              <div class="field">
                <span>Mode</span>
                <div class="segmented group">
                  <button classList={{ active: weightMode() === "brush" }} onClick={() => setWeightMode("brush")} title="Paint weights with a brush">Brush</button>
                  <button classList={{ active: weightMode() === "direct" }} onClick={() => setWeightMode("direct")} title="Select vertices (click, shift-click) and set their weights by number">Direct</button>
                </div>
              </div>
              <WeightTools />
              <label class="field">
                <span>Bone</span>
                <select value={weightBone() ?? ""} onChange={(e) => setWeightBone(e.currentTarget.value || null)}>
                  <For each={doc().skeleton.bones}>{(b) => <option value={b.id} selected={b.id === (weightBone() ?? "")}>{b.name}</option>}</For>
                </select>
              </label>
              <div class="field">
                <span>Brush</span>
                <div class="segmented group">
                  <button classList={{ active: brushMode() === "add" }} onClick={() => setBrushMode("add")}>Add</button>
                  <button classList={{ active: brushMode() === "subtract" }} onClick={() => setBrushMode("subtract")}>Remove</button>
                </div>
              </div>
              <label class="field">
                <span>Radius</span>
                <input type="range" min="5" max="150" value={brushRadius()} onInput={(e) => setBrushRadius(Number(e.currentTarget.value))} />
                <span class="num">{brushRadius()}px</span>
              </label>
              <label class="field">
                <span>Strength</span>
                <input type="range" min="0.05" max="1" step="0.05" value={brushStrength()} onInput={(e) => setBrushStrength(Number(e.currentTarget.value))} />
                <span class="num">{Math.round(brushStrength() * 100)}%</span>
              </label>
              <ShapeField value={brushShape()} onChange={setBrushShape} title="How the brush fades from its centre to its edge" />
              <div class="weight-legend">
                <span>0</span>
                <div class="ramp" />
                <span>1</span>
              </div>
              <div class="hint">Drag over the mesh to paint. Shift-click a bone to paint it.</div>
            </Show>
            <Show when={influences()}>
              {(inf) => (
                <div class="vertex-info">
                  <div class="muted">vertex {inf().v}</div>
                  <For each={inf().list}>
                    {(i) => (
                      <div class="inf-row">
                        <span>{i.bone}</span>
                        <div class="bar">
                          <div style={{ width: `${i.w * 100}%`, background: heat(i.w) }} />
                        </div>
                        <span class="num">{(i.w * 100).toFixed(0)}%</span>
                      </div>
                    )}
                  </For>
                </div>
              )}
            </Show>
          </>
        )}
      </Show>
    </div>
  );
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

function pointIn(x: number, y: number, poly: ArrayLike<number>) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Replace the mesh with a grid, ellipse or strip over its image. */
/** A falloff shape picker with a small preview of the curve. */
function ShapeField(p: { value: BrushShape; onChange: (v: BrushShape) => void; title: string }) {
  const path = () => {
    const pts: string[] = [];
    for (let i = 0; i <= 20; i++) pts.push(`${i === 0 ? "M" : "L"}${(i / 20) * 40},${14 - falloff(p.value, i / 20) * 12}`);
    return pts.join(" ");
  };
  return (
    <label class="field" title={p.title}>
      <span>Shape</span>
      <select value={p.value} onChange={(e) => p.onChange(e.currentTarget.value as BrushShape)}>
        <For each={BRUSH_SHAPES}>{(o) => <option value={o.value} selected={o.value === p.value}>{o.label}</option>}</For>
      </select>
      <svg width="40" height="16" class="shape-preview" aria-hidden="true">
        <path d={path()} fill="none" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </label>
  );
}

function MeshShapeRow(p: { t: MeshTarget }) {
  const [shape, setShape] = createSignal<MeshShape>("grid");
  const [a, setA] = createSignal(4);
  const [b, setB] = createSignal(4);
  const labels = () => (shape() === "ellipse" ? ["Edge", "Rings"] : shape() === "strip" ? ["Segments", ""] : ["Columns", "Rows"]);
  const pick = (v: MeshShape) => {
    setShape(v);
    if (v === "ellipse") (setA(16), setB(2));
    else if (v === "strip") (setA(8), setB(0));
    else (setA(4), setB(4));
  };
  return (
    <div class="btn-row" title="Replace this mesh with a shape laid over its image. Weights carry over from the nearest old vertices">
      <span class="muted small">Shape</span>
      <select value={shape()} onChange={(e) => pick(e.currentTarget.value as MeshShape)}>
        <option value="grid">Rectangle grid</option>
        <option value="ellipse">Ellipse</option>
        <option value="strip">Strip (tails, ropes)</option>
      </select>
      <NumberField label={labels()[0]} value={a()} onCommit={(v) => setA(Math.max(shape() === "ellipse" ? 3 : 1, Math.round(v)))} />
      <Show when={labels()[1]}>
        <NumberField label={labels()[1]} value={b()} onCommit={(v) => setB(Math.max(1, Math.round(v)))} />
      </Show>
      <button onClick={() => remeshShape(p.t, shape(), a(), b())}>Remesh</button>
    </div>
  );
}
