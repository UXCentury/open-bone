import {
  type Affine,
  type Attachment,
  type BoundingBoxAttachment,
  type AtlasPage,
  type UvMap,
  type BoneData,
  CONSTRAINT_PROPERTIES,
  type ConstraintTarget,
  type Id,
  type IkConstraintData,
  type ImageAsset,
  type InheritMode,
  type InputValue,
  type LocalTransform,
  type OpenBoneDocument,
  type ParticleLook,
  type ParticlesAttachment,
  type PathConstraintData,
  type PhysicsConstraintData,
  type RGBA,
  type SequenceAttachment,
  type SkinData,
  type SlotData,
  type TransformChannel,
  type TransformConstraintData,
  TRANSFORM_CHANNELS,
  DEG,
  RAD,
  activeBones,
  animationDuration,
  apply,
  constraintOrder,
  skinRequired,
  atlasUvMap,
  boneWorld,
  buildSpline,
  defaultSkin,
  findSkin,
  formatTemplate,
  identity,
  invert,
  localFromWorld,
  isTrimmed,
  multiply,
  parseHex,
  pointInPolygon,
  regionPageRect,
  remapUvs,
  sequenceCounter,
  sequenceFrameIndex,
  sequenceFrameLayout,
  setupWorld,
  shapeOutline,
  triangulate,
  worldRotation,
  worldScaleX,
  worldScaleY,
} from "@openbone/core";
import { applyAdditive, applyAnimation, inheritKeyed, localTime, splitBoneTimelines } from "./animation.ts";
import { SkeletonBounds } from "./bounds.ts";
import { unevenArm } from "./ik.ts";
import { type EmitterValues, MAX_PARTICLE_STEPS, PARTICLE_STEP, ParticleEmitter, hashString } from "./particles.ts";
import type { TextDraw } from "./text.ts";
import { type ActiveOutline, insertOutlines } from "./outline.ts";
import type { EmitterState, PhysicsParticleState, SkeletonState } from "./playback-state.ts";

export class Bone {
  parent: Bone | null = null;
  children: Bone[] = [];
  /** Local pose written by animations and scripts. */
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  shearX = 0;
  shearY = 0;
  /** Inherit mode used this frame (setup value, or an `inherit` timeline's key). */
  inherit: InheritMode = "normal";
  /**
   * False while the bone is skin-only and the current skin does not list it, or belongs to a hidden nested skeleton:
   * not posed, its slots not drawn.
   */
  active = true;
  /** The skin part of `active` (nested skeletons hide bones on top of it each frame). */
  skinActive = true;
  /**
   * Local values actually used for the world transform this frame: a copy of the pose above
   * that local-space constraints (IK, local transform constraints) may change.
   */
  applied: LocalTransform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 };
  world: Affine = identity();
  constructor(public data: BoneData) {
    this.setToSetupPose();
    this.resetApplied();
  }
  get name() {
    return this.data.name;
  }
  setToSetupPose() {
    const d = this.data;
    this.x = d.x;
    this.y = d.y;
    this.rotation = d.rotation;
    this.scaleX = d.scaleX;
    this.scaleY = d.scaleY;
    this.shearX = d.shearX;
    this.shearY = d.shearY;
    this.inherit = d.inherit;
  }
  resetApplied() {
    const a = this.applied;
    a.x = this.x;
    a.y = this.y;
    a.rotation = this.rotation;
    a.scaleX = this.scaleX;
    a.scaleY = this.scaleY;
    a.shearX = this.shearX;
    a.shearY = this.shearY;
  }
  updateWorld(root: Affine) {
    this.world = boneWorld(this.parent ? this.parent.world : root, this.applied, this.parent ? this.inherit : "normal");
  }
  /**
   * After a constraint wrote `world` directly (IK stretch, world-space transform, path, physics): store the matching
   * local values in `applied`, so anything that later rebuilds this bone from local values (a constraint that moves
   * an ancestor) keeps the result instead of silently undoing it.
   */
  syncApplied(root: Affine) {
    const parent = this.parent ? this.parent.world : root;
    Object.assign(this.applied, localFromWorld(parent, this.world, this.parent ? this.inherit : "normal", this.applied));
  }
  updateSubtree(root: Affine, includeSelf = true) {
    if (!this.active) return;
    if (includeSelf) this.updateWorld(root);
    for (const c of this.children) c.updateSubtree(root);
  }
  get worldX() {
    return this.world.x;
  }
  get worldY() {
    return this.world.y;
  }
  get worldRotation() {
    return worldRotation(this.world);
  }
  /** World -> this bone's local space. */
  worldToLocal(x: number, y: number): [number, number] {
    return apply(invert(this.world), x, y);
  }
}

export class Slot {
  color: RGBA = [1, 1, 1, 1];
  /** Two-colour tint: what the image's dark parts become (alpha unused), or null for none (black). */
  dark: RGBA | null = null;
  attachmentName: string | null = null;
  /**
   * Attachment fade (a keyed `fade`): how far the fade is (0..1; 1 = not fading) and the attachment fading out (null:
   * fading in from nothing). While fading, the old attachment is drawn under the shown one; reset by setToSetupPose.
   */
  fadeFrom: string | null = null;
  fadeProgress = 1;
  /** Mesh/path deform offsets by attachment name. */
  deform = new Map<string, number[]>();
  /** Deform offsets per bone influence (timelines with `layout: "influences"`), added on top of `deform`. */
  deformInfluences = new Map<string, number[]>();
  /** Keyed sequence frame counters by attachment name (written by `sequence` timelines). */
  sequenceFrames = new Map<string, number>();
  constructor(
    public data: SlotData,
    public bone: Bone,
  ) {
    this.setToSetupPose();
  }
  get name() {
    return this.data.name;
  }
  setToSetupPose() {
    this.color = parseHex(this.data.color);
    this.dark = this.data.dark ? parseHex(this.data.dark) : null;
    this.attachmentName = this.data.attachment;
    this.fadeFrom = null;
    this.fadeProgress = 1;
    this.deform.clear();
    this.deformInfluences.clear();
    this.sequenceFrames.clear();
  }
}

/** The texture a draw item samples: an image asset or an atlas page (both resolved by id). */
export interface TextureRef {
  id: Id;
  width: number;
  height: number;
}

export interface DrawItem {
  slot: Slot;
  attachment: Attachment;
  /** The image asset drawn; null = solid colour fill. */
  image: ImageAsset | null;
  /**
   * Texture to bind: the image itself, or its atlas page when packed. Solid shapes in a packed document point at
   * the page's white block (uvs inside it), so renderers can batch them with images; otherwise null.
   */
  texture: TextureRef | null;
  /** For packed images: the image's rect inside `texture` (page pixels, y-down). Nothing outside it belongs to the image. */
  textureRect?: { x: number; y: number; width: number; height: number };
  vertices: Float32Array; // world x,y pairs
  /** In `texture` space (0..1, v down). */
  uvs: Float32Array;
  indices: Uint16Array;
  color: RGBA;
  /**
   * Two-colour tint for images: output rgb = dark + (color - dark) * texture rgb (alpha from texture x color).
   * Unset means black, i.e. the usual multiply tint. Alpha is unused.
   */
  dark?: RGBA;
  blend: SlotData["blend"];
  stroke?: { color: RGBA; width: number; outline: Float32Array };
  /** Clipping mask this item is drawn inside (shared object for consecutive items under the same mask). */
  clip?: ClipRegion;
  /**
   * Per-vertex RGBA (4 floats per vertex, slot tint included); when set it replaces `color`. Set on particle batches
   * and on meshes with vertex colours (whose `color` stays the slot × attachment tint, for renderers that ignore it).
   */
  colors?: Float32Array;
  /**
   * Set on particle batches: `count` quads (4 vertices each: TL, TR, BR, BL). `look` circle/spark sample a soft
   * round sprite (texture id PARTICLE_DOT_TEXTURE), square a solid quad, image the item's texture.
   */
  particles?: { look: ParticleLook; count: number };
  /** Text attachments: what to draw in the box (`vertices` is the box quad, `color` the slot tint). */
  text?: TextDraw;
  /**
   * Set on the copies an outline attachment draws: `slot` is the slot whose picture they repeat and `offsets` where
   * each copy is (world x,y pairs; every copy has the same number of vertices). `color` and `dark` are the same flat
   * colour, so a renderer that draws two-colour tints can ignore this.
   */
  outline?: { slot: Slot; offsets: Float32Array };
}

/**
 * What a renderer needs from a draw item: `DrawItem` without the runtime's live slot and attachment objects. Other
 * engines that play the same documents (@openbone/wasm) produce these.
 */
export interface RenderItem extends Omit<DrawItem, "slot" | "attachment" | "image" | "clip" | "outline"> {
  slot: { data: { id: string }; name: string };
  attachment: { name: string };
  clip?: Omit<ClipRegion, "slot">;
  outline?: { slot: RenderItem["slot"]; offsets: Float32Array };
}

/** Anything a renderer can draw: a `Skeleton`, or an instance of another engine. */
export interface Drawable {
  doc: OpenBoneDocument;
  drawList(): RenderItem[];
}

/** Texture id of the built-in soft round particle sprite; renderers generate it (see `particleDotAlpha`). */
export const PARTICLE_DOT_TEXTURE = "@openbone/particle-dot";
export const PARTICLE_DOT_SIZE = 64;

/** Alpha of the soft round particle sprite at distance `r` from its centre (0 = centre, 1 = edge). */
export const particleDotAlpha = (r: number) => (r >= 1 ? 0 : r <= 0.35 ? 1 : 1 - (r - 0.35) / 0.65) ** 1.6;

/** A clipping mask in world space: outline polygon plus its triangulation (for stencil-based renderers). */
export interface ClipRegion {
  slot: Slot;
  polygon: Float32Array;
  indices: Uint16Array;
  /** Draw only outside the polygon instead of inside it. */
  inverse: boolean;
}

/** One simulated point of a physics constraint. */
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Position before the last step, for interpolating between steps. */
  px: number;
  py: number;
}

interface PhysicsState {
  origin: Particle;
  tip: Particle;
  /** Animated origin/tip seen last frame (for inertia). */
  lastO: [number, number];
  lastT: [number, number];
  /** Simulated time received, and whole steps taken (counting steps avoids float drift in the step boundary). */
  time: number;
  steps: number;
}

/** Setup values of a constraint's keyable fields (transform constraints also get `mix` = 1, a multiplier). */
function setupValues(kind: ConstraintTarget, c: object): Record<string, number> {
  const src = c as Record<string, unknown>;
  const out: Record<string, number> = kind === "transform" ? { mix: 1 } : {};
  for (const p of CONSTRAINT_PROPERTIES[kind]) {
    if (kind === "transform" && p === "mix") continue;
    out[p] = typeof src[p] === "number" ? (src[p] as number) : 0;
  }
  if (kind === "ik") {
    // Keyable switches start from the constraint's own settings.
    out.bend = src.bendPositive ? 1 : -1;
    out.stretch = src.stretch ? 1 : 0;
    out.compress = src.compress ? 1 : 0;
  }
  return out;
}

/** Most simulation steps taken in one frame; longer frames drop the excess time (avoids a spiral after a stall). */
const MAX_PHYSICS_STEPS = 8;

/** Rotate a world matrix's axes by `rad` (counter-clockwise). */
function rotateAxes(w: Affine, rad: number) {
  if (rad === 0) return;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const { a, b, c, d } = w;
  w.a = cos * a - sin * c;
  w.b = cos * b - sin * d;
  w.c = sin * a + cos * c;
  w.d = sin * b + cos * d;
}

/** Shear angle in degrees between a matrix's axes (0 when they are perpendicular). */
const skewOf = (m: Affine) => wrap((Math.atan2(m.d, m.b) - Math.atan2(m.c, m.a)) * RAD - 90);

/** Set the Y axis so the matrix has the given shear, keeping the Y axis length. */
function setSkew(w: Affine, skewDeg: number) {
  const ly = Math.hypot(w.b, w.d);
  const ang = Math.atan2(w.c, w.a) + (90 + skewDeg) * DEG;
  w.b = Math.cos(ang) * ly;
  w.d = Math.sin(ang) * ly;
}

export class Skeleton {
  bones: Bone[] = [];
  slots: Slot[] = [];
  drawOrder: Slot[] = [];
  skin: SkinData | null = null;
  /**
   * Live (keyable) constraint values by constraint id, reset from the document in setToSetupPose and
   * written by animation timelines. Transform constraints also have `mix`, a multiplier on all their mixes.
   */
  constraintValues = new Map<Id, Record<string, number>>();
  /** Placement of the skeleton (applied to root bones). */
  x = 0;
  y = 0;
  scaleX = 1;
  scaleY = 1;
  private boneById = new Map<Id, Bone>();
  private slotById = new Map<Id, Slot>();
  private images = new Map<Id, ImageAsset>();
  /** Packed images: their page, uv map and (for trimmed regions) the trimmed rect in 0..1 image space. */
  private packed = new Map<
    Id,
    {
      page: AtlasPage;
      rect: NonNullable<DrawItem["textureRect"]>;
      map: UvMap;
      regionUvs: Float32Array;
      trim: [number, number, number, number] | null;
      /** Polygon packing: outline in 0..1 image space, its page uvs and fan triangles (region attachments draw it). */
      poly: { image: Float32Array; uvs: Float32Array; indices: Uint16Array } | null;
    }
  >();
  private white: { page: AtlasPage; u: number; v: number } | null = null;
  private physicsState = new Map<Id, PhysicsState>();
  /** Seconds passed to update(); drives sequences when no animation is applied. */
  clock = 0;
  /**
   * Nested skeletons (`skeleton.nested`, same order): each one's clock (seconds, starting at its `offset`) and the
   * animation it plays (its data's, unless `setNestedAnimation` changed it). Advanced by update().
   */
  nestedClocks: number[] = [];
  nestedAnimations: (Id | null)[] = [];
  /** Constraints of hidden nested skeletons, skipped this frame. */
  private nestedOff = new Set<Id>();
  /** Local time of the (dominant) animation applied this frame, or null; sequences follow it. Reset by setToSetupPose. */
  animationTime: number | null = null;
  /** Live number input values (by input id) that sequences bound to an input read. Set by the state machine. */
  inputValues = new Map<Id, number>();
  private inputDefaults = new Map<Id, number>();
  /** Time passed to update() and not yet consumed by the physics solver. */
  private pendingDt = 0;
  private setupCache: Map<Id, Affine> | null = null;
  /**
   * How particles advance. "realtime": by the time passed to update() (players, state machines).
   * "seek": only through seekParticles(), which replays from time 0 so any time gives the same particles
   * (editor timeline, image/video export).
   */
  particleClock: "realtime" | "seek" = "realtime";
  /** Keyable emitter values by slot id (reset in setToSetupPose; timelines and state machines write them). */
  particleValues = new Map<Id, EmitterValues>();
  private emitters = new Map<Id, ParticleEmitter>();
  private particlePending = 0;
  /** Time since the last particle step, drawn as extrapolated motion. */
  private particleFrac = 0;
  /** Steps simulated since the last particle reset (seek mode). */
  private particleSteps = 0;
  private pendingBursts = new Map<Id, number>();
  /**
   * Values for text templates by input name; the state machine running this skeleton sets it. Without one (playing a
   * plain animation, previews) templates show the inputs' default values instead of the raw `{name}` text.
   */
  textValues: (name: string) => InputValue | undefined = (name) => this.inputDefaultsByName.get(name);
  private inputDefaultsByName = new Map<string, InputValue>();
  /** Text shown instead of an attachment's own template, by slot id (see setText). */
  textOverrides = new Map<Id, string>();

  constructor(public doc: OpenBoneDocument) {
    for (const bd of doc.skeleton.bones) {
      const b = new Bone(bd);
      if (bd.parent) {
        b.parent = this.boneById.get(bd.parent) ?? null;
        b.parent?.children.push(b);
      }
      this.bones.push(b);
      this.boneById.set(bd.id, b);
    }
    for (const sd of doc.skeleton.slots) {
      const bone = this.boneById.get(sd.bone);
      if (!bone) continue;
      const s = new Slot(sd, bone);
      this.slots.push(s);
      this.slotById.set(sd.id, s);
    }
    for (const img of doc.images) this.images.set(img.id, img);
    const pages = new Map(doc.atlas?.pages.map((p) => [p.id, p]));
    for (const r of doc.atlas?.regions ?? []) {
      const page = pages.get(r.page);
      if (!page || !this.images.has(r.image)) continue;
      const map = atlasUvMap(r, page);
      const trim: [number, number, number, number] | null = isTrimmed(r)
        ? [r.offsetX / r.originalWidth, r.offsetY / r.originalHeight, (r.offsetX + r.width) / r.originalWidth, (r.offsetY + r.height) / r.originalHeight]
        : null;
      const quad = trim ? new Float32Array([trim[0], trim[1], trim[2], trim[1], trim[2], trim[3], trim[0], trim[3]]) : REGION_UVS;
      const rect = regionPageRect(r);
      let poly = null;
      if (r.polygon && r.polygon.length >= 6) {
        const image = new Float32Array(r.polygon.length);
        for (let i = 0; i < image.length; i += 2) {
          image[i] = r.polygon[i] / r.originalWidth;
          image[i + 1] = r.polygon[i + 1] / r.originalHeight;
        }
        const n = image.length / 2;
        const indices = new Uint16Array((n - 2) * 3);
        for (let i = 0; i < n - 2; i++) indices.set([0, i + 1, i + 2], i * 3);
        poly = { image, uvs: remapUvs(image, map), indices };
      }
      this.packed.set(r.image, { page, rect, map, regionUvs: remapUvs(quad, map), trim, poly });
    }
    for (const sm of doc.stateMachines)
      for (const i of sm.inputs) {
        if (typeof i.default === "number") this.inputDefaults.set(i.id, i.default);
        if (i.type !== "trigger" && i.default !== undefined && !this.inputDefaultsByName.has(i.name)) this.inputDefaultsByName.set(i.name, i.default);
      }
    const w = doc.atlas?.white;
    const wp = w && pages.get(w.page);
    if (w && wp) this.white = { page: wp, u: (w.x + w.width / 2) / wp.width, v: (w.y + w.height / 2) / wp.height };
    this.updateActive();
    this.setToSetupPose();
    this.updateWorldTransform();
  }

  findBone(ref: string): Bone | undefined {
    return this.boneById.get(ref) ?? this.bones.find((b) => b.data.name === ref);
  }
  findSlot(ref: string): Slot | undefined {
    return this.slotById.get(ref) ?? this.slots.find((s) => s.data.name === ref);
  }
  boneById_(id: Id) {
    return this.boneById.get(id);
  }
  slotById_(id: Id) {
    return this.slotById.get(id);
  }

  setSkin(ref: string | null) {
    // A skin, or a skin set (its skins shown together as one combined skin).
    const skin = findSkin(this.doc, ref);
    this.keyedSkin = false;
    if (skin === this.skin && this.activeFor === skin) return;
    this.skin = skin;
    this.updateActive();
  }

  /** True while a skin key set the skin: the next setup pose puts back `skinBeforeKeys`. */
  private keyedSkin = false;
  private skinBeforeKeys: SkinData | null = null;

  /** A snapshot of what moves in this skeleton (placement, skin, physics, particles, texts); see PlaybackState. */
  saveState(): SkeletonState {
    const p6 = (q: Particle): PhysicsParticleState => [q.x, q.y, q.vx, q.vy, q.px, q.py];
    const physics: SkeletonState["physics"] = {};
    for (const [id, st] of this.physicsState) physics[id] = { origin: p6(st.origin), tip: p6(st.tip), lastO: [...st.lastO], lastT: [...st.lastT], time: st.time, steps: st.steps };
    const emitters: Record<Id, EmitterState> = {};
    for (const [id, em] of this.emitters) {
      const slot = this.slotById.get(id);
      const name = slot && this.attachmentNameOf(slot, em.data);
      if (name !== undefined) emitters[id] = em.saveState(name);
    }
    return {
      x: this.x,
      y: this.y,
      scaleX: this.scaleX,
      scaleY: this.scaleY,
      skin: this.skin?.id ?? null,
      keyedSkin: this.keyedSkin,
      skinBeforeKeys: this.skinBeforeKeys?.id ?? null,
      clock: this.clock,
      pendingDt: this.pendingDt,
      particlePending: this.particlePending,
      texts: Object.fromEntries(this.textOverrides),
      physics,
      particles: { steps: this.particleSteps, frac: this.particleFrac, emitters, bursts: Object.fromEntries(this.pendingBursts) },
      ...(this.doc.skeleton.nested?.length
        ? { nested: this.doc.skeleton.nested.map((n, i) => ({ time: this.nestedClock(i), animation: i in this.nestedAnimations ? this.nestedAnimations[i] : n.animation })) }
        : {}),
    };
  }

  /** Put back a snapshot from `saveState` (of a skeleton of the same document). Pose it again before drawing. */
  restoreState(st: SkeletonState) {
    const skin = (id: Id | null) => (id === null ? null : findSkin(this.doc, id));
    this.x = st.x;
    this.y = st.y;
    this.scaleX = st.scaleX;
    this.scaleY = st.scaleY;
    this.skin = skin(st.skin);
    this.keyedSkin = st.keyedSkin;
    this.skinBeforeKeys = skin(st.skinBeforeKeys);
    this.updateActive();
    this.clock = st.clock;
    this.pendingDt = st.pendingDt;
    this.particlePending = st.particlePending;
    this.nestedClocks = (st.nested ?? []).map((n) => n.time);
    this.nestedAnimations = [];
    (st.nested ?? []).forEach((n, i) => {
      if (n.animation !== this.doc.skeleton.nested?.[i]?.animation) this.nestedAnimations[i] = n.animation;
    });
    this.textOverrides = new Map(Object.entries(st.texts));
    const p = (q: PhysicsParticleState): Particle => ({ x: q[0], y: q[1], vx: q[2], vy: q[3], px: q[4], py: q[5] });
    this.physicsState = new Map(
      Object.entries(st.physics).map(([id, v]) => [id, { origin: p(v.origin), tip: p(v.tip), lastO: [v.lastO[0], v.lastO[1]], lastT: [v.lastT[0], v.lastT[1]], time: v.time, steps: v.steps }]),
    );
    this.particleSteps = st.particles.steps;
    this.particleFrac = st.particles.frac;
    this.pendingBursts = new Map(Object.entries(st.particles.bursts));
    this.emitters.clear();
    for (const [id, es] of Object.entries(st.particles.emitters)) {
      const slot = this.slotById.get(id);
      const att = slot && this.getAttachment(slot, es.attachment);
      if (!slot || !att || att.type !== "particles") continue;
      const em = new ParticleEmitter(att, hashString(slot.data.name));
      em.restoreState(es);
      this.emitters.set(id, em);
    }
  }

  /** The name a slot shows an attachment under (its current skin first, then the default skin), if any. */
  private attachmentNameOf(slot: Slot, att: Attachment): string | undefined {
    for (const skin of [this.skin, this.doc.skeleton.skins[0]]) {
      const atts = skin?.attachments[slot.data.id];
      if (atts) for (const [name, a] of Object.entries(atts)) if (a === att) return name;
    }
    for (const skin of this.doc.skeleton.skins) {
      const atts = skin.attachments[slot.data.id];
      if (atts) for (const [name, a] of Object.entries(atts)) if (a === att) return name;
    }
    return undefined;
  }

  /** Apply a skin key: a skin id, or null for the skin set before any skin key (the game's). Used by animations. */
  applySkinKey(id: Id | null) {
    if (!this.keyedSkin) {
      this.skinBeforeKeys = this.skin;
      this.keyedSkin = true;
    }
    const skin = id === null ? this.skinBeforeKeys : (findSkin(this.doc, id) ?? this.skinBeforeKeys);
    if (skin !== this.skin) {
      this.skin = skin;
      this.updateActive();
    }
  }

  /** Skin the active flags were computed for (undefined = never). */
  private activeFor: SkinData | null | undefined = undefined;
  /** Ids of constraints skipped with the current skin. */
  private inactiveConstraints = new Set<Id>();

  /**
   * Recompute which bones and constraints are active for the current skin (skin bones / skin constraints). setSkin
   * calls this; call it yourself after changing a skin's `bones` or `constraints` lists in place.
   */
  updateActive() {
    this.activeFor = this.skin;
    const sk = this.doc.skeleton;
    const req = skinRequired(sk);
    const active = req.bones.size ? activeBones(sk, this.skin) : null;
    for (const b of this.bones) b.active = b.skinActive = !active || active.has(b.data.id);
    this.inactiveConstraints.clear();
    const mine = new Set(this.skin?.constraints ?? []);
    const off = (id: Id) => !(this.boneById.get(id)?.active ?? true);
    for (const e of constraintOrder(sk)) {
      const c = e.data;
      let skip = req.constraints.has(c.id) && !mine.has(c.id);
      if (!skip && active) {
        // A constraint whose bones or target are inactive is skipped too.
        if (e.kind === "physics") skip = off(e.data.bone);
        else if (e.kind === "path") skip = e.data.bones.some(off) || off(this.slotById.get(e.data.target)?.bone.data.id ?? "");
        else skip = e.data.bones.some(off) || off(e.data.target);
      }
      if (skip) this.inactiveConstraints.add(c.id);
    }
  }

  /** Whether a constraint is applied with the current skin. */
  isConstraintActive(id: Id): boolean {
    return !this.inactiveConstraints.has(id);
  }

  setToSetupPose() {
    if (this.keyedSkin) {
      this.keyedSkin = false;
      if (this.skin !== this.skinBeforeKeys) {
        this.skin = this.skinBeforeKeys;
        this.updateActive();
      }
    }
    for (const b of this.bones) b.setToSetupPose();
    for (const s of this.slots) s.setToSetupPose();
    this.drawOrder = this.slots.slice();
    this.animationTime = null;
    this.constraintValues.clear();
    this.particleValues.clear();
    const sk = this.doc.skeleton;
    for (const kind of ["ik", "transform", "path", "physics"] as const)
      for (const c of sk[kind] ?? []) this.constraintValues.set(c.id, setupValues(kind, c));
  }

  private values(kind: ConstraintTarget, c: { id: Id }): Record<string, number> {
    let v = this.constraintValues.get(c.id);
    if (!v) this.constraintValues.set(c.id, (v = setupValues(kind, c)));
    return v;
  }

  /** Advance simulated time (physics). Call once per frame before updateWorldTransform. */
  update(dt: number) {
    if (dt > 0) {
      this.pendingDt += dt;
      this.clock += dt;
      this.particlePending += dt;
      const list = this.doc.skeleton.nested ?? [];
      for (let i = 0; i < list.length; i++) this.nestedClocks[i] = this.nestedClock(i) + dt * list[i].speed;
    }
  }

  // ---------------- Nested skeletons ----------------

  private nestedClock(i: number): number {
    return this.nestedClocks[i] ?? this.doc.skeleton.nested![i].offset;
  }

  private nestedIndex(name: string): number {
    const list = this.doc.skeleton.nested ?? [];
    const i = list.findIndex((n) => n.name === name || n.id === name);
    if (i < 0) throw new Error(`Nested skeleton "${name}" not found. Nested skeletons: ${list.map((n) => n.name).join(", ") || "(none)"}`);
    return i;
  }

  /** A nested skeleton's clock (seconds). */
  getNestedTime(name: string): number {
    return this.nestedClock(this.nestedIndex(name));
  }

  /** Set a nested skeleton's clock (seconds), e.g. 0 to play its animation from the start again. */
  setNestedTime(name: string, time: number) {
    this.nestedClocks[this.nestedIndex(name)] = time;
  }

  /**
   * Play another of a nested skeleton's animations (name, with or without the `nested/` prefix, or id), or null to hold
   * its setup pose. Its clock restarts at 0 unless `restart` is false.
   */
  setNestedAnimation(name: string, animation: string | null, restart = true) {
    const i = this.nestedIndex(name);
    const n = this.doc.skeleton.nested![i];
    let id: Id | null = null;
    if (animation !== null) {
      const a = this.doc.animations.find((x) => n.animations.includes(x.id) && (x.id === animation || x.name === animation || x.name === `${n.name}/${animation}`));
      if (!a) throw new Error(`"${animation}" is not an animation of the nested skeleton "${n.name}"`);
      id = a.id;
    }
    this.nestedAnimations[i] = id;
    if (restart) this.nestedClocks[i] = 0;
  }

  /**
   * Show or hide each nested skeleton (shown while its host slot has an attachment) and pose the shown ones with their
   * animation at their clock. Runs first in updateWorldTransform, before sliders.
   */
  private applyNested() {
    const list = this.doc.skeleton.nested;
    this.nestedOff.clear();
    if (!list?.length) return;
    const savedTime = this.animationTime;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const host = this.slotById.get(n.slot);
      const shown = !!host && host.bone.active && this.getAttachment(host) !== null;
      for (const id of n.bones) {
        const b = this.boneById.get(id);
        if (b) b.active = shown && b.skinActive;
      }
      if (!shown) {
        for (const c of n.constraints) this.nestedOff.add(c);
        continue;
      }
      const animId = i in this.nestedAnimations ? this.nestedAnimations[i] : n.animation;
      const anim = animId ? this.doc.animations.find((a) => a.id === animId) : undefined;
      if (anim) applyAnimation(this, anim, localTime(anim, this.nestedClock(i), n.loop), 1);
    }
    this.animationTime = savedTime;
  }

  // ---------------- Particles ----------------

  /** Forget every particle; emitters restart (and prewarm) on their next step. */
  resetParticles() {
    this.emitters.clear();
    this.pendingBursts.clear();
    this.particlePending = 0;
    this.particleFrac = 0;
    this.particleSteps = 0;
  }

  /** Simulated particle time (seek mode: steps × PARTICLE_STEP plus the drawn fraction). */
  get particleTime() {
    return this.particleSteps * PARTICLE_STEP + this.particleFrac;
  }

  /**
   * Deterministically bring particles to time `t`. `pose(time)` must pose the skeleton at that time
   * (setToSetupPose, apply animations, updateWorldTransform); it is called once per simulation step that is
   * still missing. Seeking backwards replays from 0. Pose the skeleton at `t` yourself afterwards to draw.
   */
  seekParticles(t: number, pose: (time: number) => void) {
    this.particleClock = "seek";
    this.particlePending = 0;
    const target = Math.max(0, Math.floor(t / PARTICLE_STEP + 1e-6));
    if (target < this.particleSteps) this.resetParticles();
    while (this.particleSteps < target) {
      pose(this.particleSteps * PARTICLE_STEP);
      this.stepParticles(PARTICLE_STEP);
      this.particleSteps++;
    }
    this.particleFrac = Math.max(0, Math.min(PARTICLE_STEP, t - target * PARTICLE_STEP));
  }

  /** Turn a slot's emitter on/off from outside the timeline (kept until the next setToSetupPose). */
  setEmitting(slotRef: string, emitting: boolean) {
    const slot = this.findSlot(slotRef);
    if (slot) this.particleValues.set(slot.data.id, { ...this.particleValues.get(slot.data.id), emitting });
  }

  /** Restart a slot's emitter cycle (its bursts fire again). */
  restartEmitter(slotRef: string) {
    const slot = this.findSlot(slotRef);
    if (slot) this.emitters.get(slot.data.id)?.restart();
  }

  /** Spawn `count` particles from a slot's emitter on the next step. */
  emitParticles(slotRef: string, count: number) {
    const slot = this.findSlot(slotRef);
    if (slot && count > 0) this.pendingBursts.set(slot.data.id, (this.pendingBursts.get(slot.data.id) ?? 0) + count);
  }

  /** The emitter simulating a slot's current particles attachment (null when it shows something else). */
  emitter(slotRef: string): ParticleEmitter | null {
    const slot = this.findSlot(slotRef);
    const em = slot ? this.emitters.get(slot.data.id) : undefined;
    return em && slot && em.data === this.getAttachment(slot) ? em : null;
  }

  private stepParticles(h: number) {
    for (const slot of this.slots) {
      if (!slot.bone.active) continue;
      const att = this.getAttachment(slot);
      const id = slot.data.id;
      if (!att || att.type !== "particles") {
        this.emitters.delete(id);
        continue;
      }
      let em = this.emitters.get(id);
      if (!em || em.data !== att) {
        em = new ParticleEmitter(att, hashString(slot.data.name));
        this.emitters.set(id, em);
      }
      const burst = this.pendingBursts.get(id);
      if (burst) em.pending += burst;
      em.step(h, slot.bone.world, this.particleValues.get(id));
    }
    this.pendingBursts.clear();
  }

  private advanceParticles(dt: number) {
    const acc = this.particleFrac + dt;
    const n = Math.floor(acc / PARTICLE_STEP + 1e-6);
    const steps = Math.min(n, MAX_PARTICLE_STEPS);
    for (let i = 0; i < steps; i++) this.stepParticles(PARTICLE_STEP);
    this.particleSteps += steps;
    this.particleFrac = Math.max(0, Math.min(PARTICLE_STEP, acc - n * PARTICLE_STEP));
  }

  /** Forget physics motion: the next frame starts at rest on the animated pose. */
  resetPhysics() {
    this.physicsState.clear();
    this.pendingDt = 0;
  }

  /**
   * Factor applied to physics gravity/wind and IK softness on each axis: `referenceScale / 100` times the skeleton's
   * placement scale (signed, so gravity keeps pointing down the skeleton when it is flipped).
   */
  get unitScaleX() {
    return ((this.doc.skeleton.referenceScale ?? 100) / 100) * this.scaleX;
  }
  get unitScaleY() {
    return ((this.doc.skeleton.referenceScale ?? 100) / 100) * this.scaleY;
  }

  private get rootMatrix(): Affine {
    return { a: this.scaleX, b: 0, c: 0, d: this.scaleY, x: this.x, y: this.y };
  }

  /**
   * Solve world transforms, then the active constraints in their update order (`constraintOrder`; by default IK,
   * transform, path, physics). Inactive (skin-only) bones and constraints are skipped.
   */
  updateWorldTransform() {
    this.applyNested();
    this.applySliders();
    const root = this.rootMatrix;
    for (const b of this.bones) {
      if (!b.active) continue;
      b.resetApplied();
      b.updateWorld(root);
    }
    const dt = this.pendingDt;
    this.pendingDt = 0;
    for (const e of constraintOrder(this.doc.skeleton)) {
      if (this.inactiveConstraints.has(e.data.id) || this.nestedOff.has(e.data.id)) continue;
      switch (e.kind) {
        case "ik":
          this.applyIk(e.data, this.values("ik", e.data));
          break;
        case "transform":
          this.applyTransform(e.data, this.values("transform", e.data));
          break;
        case "path":
          this.applyPath(e.data, this.values("path", e.data));
          break;
        case "physics":
          this.applyPhysics(e.data, this.values("physics", e.data), dt);
          break;
      }
    }
    const pdt = this.particlePending;
    this.particlePending = 0;
    if (this.particleClock === "realtime" && pdt > 0) this.advanceParticles(pdt);
  }

  // ---------------- Sliders ----------------

  /** Sliders scrub an animation from a driver (a bone's local property or a number input), before constraints. */
  private applySliders() {
    const list = this.doc.skeleton.sliders;
    if (!list?.length) return;
    // A slider's animation must not take over the time sequences follow (that belongs to the main animation).
    const savedTime = this.animationTime;
    for (const sl of list) {
      if (sl.mix <= 0) continue;
      const anim = this.doc.animations.find((a) => a.id === sl.animation);
      if (!anim) continue;
      let v: number | undefined;
      if (sl.bone) v = this.boneById.get(sl.bone)?.[sl.property ?? "rotation"];
      else if (sl.input) v = this.inputValues.get(sl.input) ?? this.inputDefaults.get(sl.input) ?? 0;
      if (v === undefined) continue;
      const span = sl.to - sl.from;
      let f = span === 0 ? 0 : (v - sl.from) / span;
      f = sl.loop ? f - Math.floor(f) : Math.min(1, Math.max(0, f));
      const t0 = sl.timeFrom ?? 0;
      const t1 = sl.timeTo ?? animationDuration(anim);
      const t = t0 + f * (t1 - t0);
      if (!sl.additive) {
        applyAnimation(this, anim, t, sl.mix);
        continue;
      }
      // Additive: bone keys add their change from the setup pose on top of the current pose; everything else
      // (colours, constraint values…) mixes in by `mix`.
      const [boneTls, other] = splitBoneTimelines(anim);
      applyAdditive(this, sl.mix, () => applyAnimation(this, boneTls, t, 1), inheritKeyed(anim, t));
      if (other.timelines.length) applyAnimation(this, other, t, sl.mix);
    }
    this.animationTime = savedTime;
  }

  // ---------------- IK ----------------

  private applyIk(c: IkConstraintData, v: Record<string, number>) {
    const mix = v.mix;
    if (mix <= 0) return;
    // Bend, stretch and compress can be keyed (stepped); otherwise they are the constraint's settings.
    const bendPositive = (v.bend ?? (c.bendPositive ? 1 : -1)) > 0;
    const stretch = (v.stretch ?? (c.stretch ? 1 : 0)) > 0;
    const compress = (v.compress ?? (c.compress ? 1 : 0)) > 0;
    const uniform = !!c.uniform;
    const target = this.boneById.get(c.target);
    const bones = c.bones.map((id) => this.boneById.get(id)).filter(Boolean) as Bone[];
    if (!target || bones.length === 0) return;
    const root = this.rootMatrix;
    const tx = target.world.x;
    const ty = target.world.y;
    if (bones.length === 1) {
      const b = bones[0];
      const pw = b.parent ? b.parent.world : root;
      const inv = invert(pw);
      const dx = tx - b.world.x;
      const dy = ty - b.world.y;
      const lx = inv.a * dx + inv.b * dy;
      const ly = inv.c * dx + inv.d * dy;
      const want = Math.atan2(ly, lx) * RAD - b.applied.shearX;
      b.applied.rotation += wrap(want - b.applied.rotation) * mix;
      b.updateWorld(root);
      const len = b.data.length * worldScaleX(b.world);
      if ((stretch || compress) && len > 1e-6) {
        const k = Math.hypot(dx, dy) / len;
        if ((k > 1 && stretch) || (k < 1 && compress)) {
          const s = 1 + (k - 1) * mix;
          b.world.a *= s;
          b.world.c *= s;
          // Width: uniform scales it with the length, volume keeps the area (1 / s), otherwise it stays.
          const u = uniform ? s : c.volume && s > 1e-6 ? 1 / s : 1;
          b.world.b *= u;
          b.world.d *= u;
          b.syncApplied(root);
        }
      }
      b.updateSubtree(root, false);
      return;
    }
    const [p, ch] = bones;
    const det = (m: Affine) => Math.sign(m.a * m.d - m.b * m.c) || 1;
    const px = p.world.x;
    const py = p.world.y;
    const dRaw = Math.hypot(tx - px, ty - py);
    const ux = dRaw > 1e-9 ? (tx - px) / dRaw : 1;
    const uy = dRaw > 1e-9 ? (ty - py) / dRaw : 0;
    const l1 = Math.hypot(ch.world.x - px, ch.world.y - py);
    const l2 = ch.data.length * worldScaleX(ch.world);
    // Uneven scale or shear on the way: the bones' lengths change as they turn (see ik.ts).
    const uneven = ch.parent === p && ch.inherit === "normal" && (!p.parent || p.inherit === "normal") ? unevenArm(p.parent ? p.parent.world : root, p.applied, ch.applied, ch.data.length, bendPositive, ux, uy) : null;
    const reach = uneven ? uneven.reach : l1 + l2;
    const near = uneven ? uneven.near : Math.abs(l1 - l2);
    // Soft IK: inside `softness` of full extension, the reached distance approaches full
    // extension exponentially instead of snapping straight.
    let dSoft = dRaw;
    const soft = Math.min((v.softness ?? 0) * Math.abs(this.unitScaleX), reach);
    if (soft > 1e-6 && dRaw > reach - soft) dSoft = reach - soft + soft * (1 - Math.exp(-(dRaw - (reach - soft)) / soft));
    const dEff = Math.min(Math.max(dSoft, near + 1e-4), reach - 1e-4);
    // The point actually aimed at (equal to the target when it is reachable and softness is off).
    const ax = px + ux * dEff;
    const ay = py + uy * dEff;
    const pRot = p.applied.rotation;
    const cRot = ch.applied.rotation;
    let deltaP: number;
    let deltaC: number;
    if (uneven) {
      const [rp, rc] = uneven.solve(dEff);
      deltaP = wrap(rp - pRot);
      deltaC = wrap(rc - cRot);
    } else {
      const base = Math.atan2(uy, ux);
      const cosA = (l1 * l1 + dEff * dEff - l2 * l2) / (2 * l1 * dEff || 1);
      const a1 = base + (bendPositive ? -1 : 1) * Math.acos(Math.max(-1, Math.min(1, cosA)));
      // Rotate parent so its child origin points along a1.
      const curDir = Math.atan2(ch.world.y - py, ch.world.x - px);
      const sP = det(p.parent ? p.parent.world : root);
      deltaP = wrap((a1 - curDir) * RAD) * sP;
      p.applied.rotation = pRot + deltaP;
      p.updateSubtree(root);
      // Child aims from the elbow at the aim point.
      const want = Math.atan2(ay - ch.world.y, ax - ch.world.x) * RAD;
      const sC = det(p.world);
      deltaC = wrap(want - ch.worldRotation) * sC;
    }
    p.applied.rotation = pRot + deltaP * mix;
    ch.applied.rotation = cRot + deltaC * mix;
    p.updateWorld(root);
    ch.updateWorld(root);
    // Stretch: scale both bones along their length so the tip reaches the real target.
    if (stretch && dRaw > dEff + 1e-9) {
      const s = 1 + (dRaw / dEff - 1) * mix;
      const cw = ch.world;
      const u = uniform ? s : c.volume ? 1 / s : 1;
      p.world.a *= s;
      p.world.c *= s;
      p.world.b *= u;
      p.world.d *= u;
      const [ox, oy] = apply(p.world, ch.applied.x, ch.applied.y);
      ch.world = { a: cw.a * s, b: cw.b * u, c: cw.c * s, d: cw.d * u, x: ox, y: oy };
      p.syncApplied(root);
      ch.syncApplied(root);
    }
    ch.updateSubtree(root, false);
    for (const sib of p.children) if (sib !== ch) sib.updateSubtree(root);
  }

  // ---------------- Transform ----------------

  private setupWorldOf(id: Id): Affine {
    this.setupCache ??= setupWorld(this.doc);
    return multiply(this.rootMatrix, this.setupCache.get(id) ?? identity());
  }

  private applyTransform(c: TransformConstraintData, v: Record<string, number>) {
    const m = v.mix ?? 1;
    const mr = v.mixRotate * m;
    const mt = v.mixTranslate * m;
    const ms = v.mixScale * m;
    const mh = (v.mixShear ?? 0) * m;
    if (mr === 0 && mt === 0 && ms === 0 && mh === 0) return;
    const target = this.boneById.get(c.target);
    if (!target) return;
    const root = this.rootMatrix;
    if (c.map?.length) {
      this.applyTransformMap(c, target, { rotation: mr, x: mt, y: mt, scaleX: ms, scaleY: ms, shearY: mh });
      return;
    }
    const offScaleX = c.offsetScaleX ?? 0;
    const offScaleY = c.offsetScaleY ?? 0;
    const offShear = c.offsetShear ?? 0;
    for (const id of c.bones) {
      const b = this.boneById.get(id);
      if (!b || b === target) continue;
      if (c.local) {
        const p = b.applied;
        const t = target.applied;
        if (c.relative) {
          const s = target.data;
          p.rotation += (wrap(t.rotation - s.rotation) + c.offsetRotation) * mr;
          p.x += (t.x - s.x + c.offsetX) * mt;
          p.y += (t.y - s.y + c.offsetY) * mt;
          p.scaleX *= 1 + ((s.scaleX ? t.scaleX / s.scaleX : 1) - 1 + offScaleX) * ms;
          p.scaleY *= 1 + ((s.scaleY ? t.scaleY / s.scaleY : 1) - 1 + offScaleY) * ms;
          p.shearY += (t.shearY - s.shearY + offShear) * mh;
        } else {
          p.rotation += wrap(t.rotation + c.offsetRotation - p.rotation) * mr;
          p.x += (t.x + c.offsetX - p.x) * mt;
          p.y += (t.y + c.offsetY - p.y) * mt;
          p.scaleX += (t.scaleX + offScaleX - p.scaleX) * ms;
          p.scaleY += (t.scaleY + offScaleY - p.scaleY) * ms;
          p.shearY += (t.shearY + offShear - p.shearY) * mh;
        }
        b.updateSubtree(root);
        continue;
      }
      const w = b.world;
      const t = target.world;
      if (c.relative) {
        const s = this.setupWorldOf(target.data.id);
        if (mr !== 0) rotateAxes(w, (wrap(worldRotation(t) - worldRotation(s)) + c.offsetRotation) * mr * DEG);
        if (mt !== 0) {
          w.x += (t.x - s.x + c.offsetX) * mt;
          w.y += (t.y - s.y + c.offsetY) * mt;
        }
        if (ms !== 0) {
          const kx = 1 + (worldScaleX(t) / (worldScaleX(s) || 1) - 1 + offScaleX) * ms;
          const ky = 1 + (worldScaleY(t) / (worldScaleY(s) || 1) - 1 + offScaleY) * ms;
          w.a *= kx;
          w.c *= kx;
          w.b *= ky;
          w.d *= ky;
        }
        if (mh !== 0) setSkew(w, skewOf(w) + (wrap(skewOf(t) - skewOf(s)) + offShear) * mh);
      } else {
        if (mr !== 0) rotateAxes(w, wrap(worldRotation(t) + c.offsetRotation - worldRotation(w)) * mr * DEG);
        if (mt !== 0) {
          const [ox, oy] = apply(t, c.offsetX, c.offsetY);
          w.x += (ox - w.x) * mt;
          w.y += (oy - w.y) * mt;
        }
        if (ms !== 0) {
          const sx = worldScaleX(w) || 1;
          const sy = worldScaleY(w) || 1;
          const kx = (sx + (worldScaleX(t) + offScaleX - sx) * ms) / sx;
          const ky = (sy + (worldScaleY(t) + offScaleY - sy) * ms) / sy;
          w.a *= kx;
          w.c *= kx;
          w.b *= ky;
          w.d *= ky;
        }
        if (mh !== 0) {
          const sb = skewOf(w);
          setSkew(w, sb + wrap(skewOf(t) + offShear - sb) * mh);
        }
      }
      b.syncApplied(root);
      b.updateSubtree(root, false);
    }
  }

  /** Source value of one mapping channel: the target's local or world value, or its change from setup (`relative`). */
  private transformSource(c: TransformConstraintData, target: Bone, ch: TransformChannel): number {
    if (c.localSource ?? c.local) {
      const t = target.applied;
      if (!c.relative) return t[ch];
      const s = target.data;
      switch (ch) {
        case "rotation":
          return wrap(t.rotation - s.rotation);
        case "scaleX":
          return (s.scaleX ? t.scaleX / s.scaleX : 1) - 1;
        case "scaleY":
          return (s.scaleY ? t.scaleY / s.scaleY : 1) - 1;
        default:
          return t[ch] - s[ch];
      }
    }
    const t = target.world;
    const s = c.relative ? this.setupWorldOf(target.data.id) : null;
    switch (ch) {
      case "rotation":
        return s ? wrap(worldRotation(t) - worldRotation(s)) : worldRotation(t);
      case "x":
        return s ? t.x - s.x : t.x;
      case "y":
        return s ? t.y - s.y : t.y;
      case "scaleX":
        return s ? worldScaleX(t) / (worldScaleX(s) || 1) - 1 : worldScaleX(t);
      case "scaleY":
        return s ? worldScaleY(t) / (worldScaleY(s) || 1) - 1 : worldScaleY(t);
      case "shearY":
        return s ? wrap(skewOf(t) - skewOf(s)) : skewOf(t);
    }
  }

  /**
   * Transform constraint with a property mapping: each mapping's value (offset + source x scale, clamped) is summed
   * per written property, then each constrained bone moves toward it (or, `relative`, has it added) by that
   * property's mix, in the order rotation, x, y, scaleX, scaleY, shearY.
   */
  private applyTransformMap(c: TransformConstraintData, target: Bone, mixes: Record<TransformChannel, number>) {
    const values = new Map<TransformChannel, number>();
    for (const m of c.map!) {
      let v = m.offset + this.transformSource(c, target, m.from) * m.scale;
      if (m.min !== undefined) v = Math.max(m.min, v);
      if (m.max !== undefined) v = Math.min(m.max, v);
      values.set(m.to, (values.get(m.to) ?? 0) + v);
    }
    const root = this.rootMatrix;
    const rel = c.relative;
    for (const id of c.bones) {
      const b = this.boneById.get(id);
      if (!b || b === target) continue;
      for (const ch of TRANSFORM_CHANNELS) {
        const val = values.get(ch);
        const mix = mixes[ch];
        if (val === undefined || mix === 0) continue;
        if (c.local) {
          const p = b.applied;
          if (ch === "scaleX" || ch === "scaleY") p[ch] = rel ? p[ch] * (1 + val * mix) : p[ch] + (val - p[ch]) * mix;
          else if (rel) p[ch] += val * mix;
          else if (ch === "rotation" || ch === "shearY") p[ch] += wrap(val - p[ch]) * mix;
          else p[ch] += (val - p[ch]) * mix;
          continue;
        }
        const w = b.world;
        switch (ch) {
          case "rotation":
            rotateAxes(w, (rel ? val : wrap(val - worldRotation(w))) * mix * DEG);
            break;
          case "x":
            w.x += rel ? val * mix : (val - w.x) * mix;
            break;
          case "y":
            w.y += rel ? val * mix : (val - w.y) * mix;
            break;
          case "scaleX":
          case "scaleY": {
            const cur = (ch === "scaleX" ? worldScaleX(w) : worldScaleY(w)) || 1;
            const k = (rel ? cur * (1 + val * mix) : cur + (val - cur) * mix) / cur;
            if (ch === "scaleX") {
              w.a *= k;
              w.c *= k;
            } else {
              w.b *= k;
              w.d *= k;
            }
            break;
          }
          case "shearY": {
            const sb = skewOf(w);
            setSkew(w, sb + (rel ? val : wrap(val - sb)) * mix);
            break;
          }
        }
      }
      if (c.local) b.updateSubtree(root);
      else {
        b.syncApplied(root);
        b.updateSubtree(root, false);
      }
    }
  }

  // ---------------- Path ----------------

  private applyPath(c: PathConstraintData, v: Record<string, number>) {
    const { mixRotate, mixX, mixY } = v;
    if (mixRotate <= 0 && mixX <= 0 && mixY <= 0) return;
    const slot = this.slotById.get(c.target);
    if (!slot) return;
    const att = this.getAttachment(slot);
    if (!att || att.type !== "path") return;
    const spline = buildSpline(this.attachmentWorldVertices(slot, att), att.closed, c.constantSpeed !== false);
    const total = spline.length;
    if (total <= 1e-9) return;
    const bones = c.bones.map((id) => this.boneById.get(id)).filter(Boolean) as Bone[];
    const n = bones.length;
    if (!n) return;
    const lengths = bones.map((b) => b.data.length * worldScaleX(b.world));
    const sumLen = lengths.reduce((s, l) => s + l, 0);
    // Distance along the path of each bone origin, plus one past the last bone's tip.
    const dist = new Array<number>(n + 1);
    dist[0] = c.positionMode === "percent" ? v.position * total : v.position;
    for (let i = 0; i < n; i++) {
      let gap: number;
      switch (c.spacingMode) {
        case "fixed":
          gap = v.spacing;
          break;
        case "percent":
          gap = v.spacing * total;
          break;
        case "proportional":
          gap = v.spacing * total * (sumLen > 0 ? lengths[i] / sumLen : 1 / n);
          break;
        default:
          gap = lengths[i] + v.spacing;
      }
      dist[i + 1] = dist[i] + gap;
    }
    const pts = dist.map((d) => spline.sample(d));
    const root = this.rootMatrix;
    const off = c.offsetRotation * DEG;
    for (let i = 0; i < n; i++) {
      const b = bones[i];
      const w = b.world;
      const p = pts[i];
      w.x += (p.x - w.x) * mixX;
      w.y += (p.y - w.y) * mixY;
      if (mixRotate > 0) {
        let ang = p.angle;
        if (c.rotateMode !== "tangent") {
          // Aim from where the bone now is at the next placed point.
          const q = pts[i + 1];
          const dx = q.x - w.x;
          const dy = q.y - w.y;
          const d = Math.hypot(dx, dy);
          if (d > 1e-6) {
            ang = Math.atan2(dy, dx);
            if (c.rotateMode === "chainScale" && lengths[i] > 1e-6) {
              const k = 1 + (d / lengths[i] - 1) * mixRotate;
              w.a *= k;
              w.c *= k;
            }
          }
        }
        rotateAxes(w, wrap((ang + off) * RAD - worldRotation(w)) * mixRotate * DEG);
        b.syncApplied(root);
      }
      b.updateSubtree(root, false);
    }
  }

  // ---------------- Physics ----------------

  private applyPhysics(c: PhysicsConstraintData, v: Record<string, number>, dt: number) {
    const b = this.boneById.get(c.bone);
    if (!b) return;
    const w = b.world;
    const len = b.data.length > 1e-6 ? b.data.length : 1;
    const ox = w.x;
    const oy = w.y;
    const [tx, ty] = apply(w, len, 0);
    let st = this.physicsState.get(c.id);
    if (!st) {
      const at = (x: number, y: number): Particle => ({ x, y, vx: 0, vy: 0, px: x, py: y });
      st = { origin: at(ox, oy), tip: at(tx, ty), lastO: [ox, oy], lastT: [tx, ty], time: 0, steps: 0 };
      this.physicsState.set(c.id, st);
    }
    // Inertia: the part of the bone's movement not resisted is carried straight into the particles.
    const carry = 1 - Math.min(1, Math.max(0, v.inertia));
    const shift = (p: Particle, dx: number, dy: number) => {
      p.x += dx;
      p.y += dy;
      p.px += dx;
      p.py += dy;
    };
    shift(st.origin, (ox - st.lastO[0]) * carry, (oy - st.lastO[1]) * carry);
    shift(st.tip, (tx - st.lastT[0]) * carry, (ty - st.lastT[1]) * carry);
    st.lastO = [ox, oy];
    st.lastT = [tx, ty];

    const h = 1 / Math.max(1, c.fps || 60);
    st.time += dt;
    const due = Math.floor(st.time / h + 1e-6);
    if (due - st.steps > MAX_PHYSICS_STEPS) st.steps = due - MAX_PHYSICS_STEPS;
    // Spring constant per unit mass, capped so explicit integration stays stable.
    const k = Math.min(Math.max(0, v.strength) / Math.max(1e-6, v.mass), 1 / (h * h));
    const decay = Math.exp(-Math.max(0, v.damping) * h);
    const wind = v.wind * this.unitScaleX;
    const gravity = v.gravity * this.unitScaleY;
    const step = (p: Particle, gx: number, gy: number) => {
      p.px = p.x;
      p.py = p.y;
      p.vx = (p.vx + ((gx - p.x) * k + wind) * h) * decay;
      p.vy = (p.vy + ((gy - p.y) * k - gravity) * h) * decay;
      p.x += p.vx * h;
      p.y += p.vy * h;
    };
    for (; st.steps < due; st.steps++) {
      step(st.origin, ox, oy);
      step(st.tip, tx, ty);
    }
    const mix = Math.min(1, Math.max(0, v.mix));
    if (mix <= 0) return;
    // Draw between the last two steps so motion is smooth at any frame rate.
    const f = Math.min(1, Math.max(0, st.time / h - st.steps));
    const lerpP = (p: Particle): [number, number] => [p.px + (p.x - p.px) * f, p.py + (p.y - p.py) * f];
    const [sox, soy] = lerpP(st.origin);
    const [stx, sty] = lerpP(st.tip);
    w.x = ox + (sox - ox) * c.x * mix;
    w.y = oy + (soy - oy) * c.y * mix;
    if (c.rotate > 0 || c.scaleX > 0) {
      const dx = stx - w.x;
      const dy = sty - w.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-9) {
        const base = Math.atan2(ty - oy, tx - ox);
        rotateAxes(w, wrap((Math.atan2(dy, dx) - base) * RAD) * c.rotate * mix * DEG);
        if (c.scaleX > 0 && b.data.length > 1e-6) {
          // Stretch relative to the bone's rest length in world space (its tip distance before simulating).
          const rest = Math.hypot(tx - ox, ty - oy) || len;
          const s = 1 + (d / rest - 1) * c.scaleX * mix;
          w.a *= s;
          w.c *= s;
          if (c.volume && s > 1e-6) {
            w.b /= s;
            w.d /= s;
          }
        }
      }
    }
    b.syncApplied(this.rootMatrix);
    b.updateSubtree(this.rootMatrix, false);
  }

  /**
   * Frame counter of a sequence on a slot: a keyed value, else the bound input's value, else
   * floor(time x fps), where time is the applied animation's time or the skeleton clock. Offset included.
   */
  sequenceCounter(slot: Slot, att: SequenceAttachment): number {
    const keyed = slot.sequenceFrames.get(att.name);
    if (keyed !== undefined) return Math.floor(keyed + 1e-6) + att.offset;
    if (att.input) {
      const v = this.inputValues.get(att.input) ?? this.inputDefaults.get(att.input);
      if (v !== undefined) return Math.floor(v + 1e-6) + att.offset;
    }
    return sequenceCounter(att.fps, att.offset, this.animationTime ?? this.clock);
  }

  /** Index of the sequence frame shown on a slot now (-1 = none). */
  sequenceFrame(slot: Slot, att: SequenceAttachment): number {
    return sequenceFrameIndex(att.frames.length, att.mode, this.sequenceCounter(slot, att));
  }

  /** Draw item for one frame of a sequence (null when hidden or the frame's image is missing). */
  private sequenceItem(slot: Slot, att: SequenceAttachment, index: number): DrawItem | null {
    const frame = att.frames[index];
    const image = frame && this.images.get(frame.image);
    if (!frame || !image) return null;
    const color = mulColor(slot.color, parseHex(att.color));
    if (color[3] <= 0) return null;
    const { uv, quad } = sequenceFrameLayout(frame, image.width, image.height);
    const packed = this.packed.get(frame.image);
    let [u0, v0, u1, v1] = uv;
    let [q0, p0, q1, p1] = quad;
    if (packed?.trim) {
      // The atlas holds only part of the image: draw the overlap of the frame and the packed part.
      const [a0, b0, a1, b1] = packed.trim;
      const nu0 = Math.max(u0, a0), nv0 = Math.max(v0, b0), nu1 = Math.min(u1, a1), nv1 = Math.min(v1, b1);
      if (nu0 >= nu1 || nv0 >= nv1) return null;
      const fx = (u: number) => q0 + ((u - u0) / (u1 - u0)) * (q1 - q0);
      const fy = (v: number) => p0 + ((v - v0) / (v1 - v0)) * (p1 - p0);
      [q0, p0, q1, p1] = [fx(nu0), fy(nv0), fx(nu1), fy(nv1)];
      [u0, v0, u1, v1] = [nu0, nv0, nu1, nv1];
    }
    let vertices = this.attachmentWorldVertices(slot, att);
    if (q0 !== 0 || p0 !== 0 || q1 !== 1 || p1 !== 1) vertices = trimQuad(vertices, [q0, p0, q1, p1]);
    const quadUvs = new Float32Array([u0, v0, u1, v0, u1, v1, u0, v1]);
    const texture = packed ? packed.page : image;
    const uvs = packed ? remapUvs(quadUvs, packed.map) : quadUvs;
    // Only the frame's own pixels belong to it (sheet neighbours and atlas padding do not).
    const whole = !packed && u0 === 0 && v0 === 0 && u1 === 1 && v1 === 1;
    const textureRect = whole
      ? undefined
      : {
          // Bounding box of the quad's uvs (a rotated atlas region swaps its corners).
          x: Math.min(uvs[0], uvs[4]) * texture.width,
          y: Math.min(uvs[1], uvs[5]) * texture.height,
          width: Math.abs(uvs[4] - uvs[0]) * texture.width,
          height: Math.abs(uvs[5] - uvs[1]) * texture.height,
        };
    return {
      slot,
      attachment: att,
      image,
      texture,
      ...(textureRect ? { textureRect } : {}),
      vertices,
      uvs,
      indices: REGION_INDICES,
      color,
      ...(slot.dark ? { dark: slot.dark } : {}),
      blend: slot.data.blend,
    };
  }

  /** Show fixed text (or a template) in a slot's text attachment instead of its own; null restores it. */
  setText(slotRef: string, text: string | null) {
    const slot = this.findSlot(slotRef);
    if (!slot) throw new Error(`Slot "${slotRef}" not found`);
    if (text === null) this.textOverrides.delete(slot.data.id);
    else this.textOverrides.set(slot.data.id, text);
  }

  /** The text a slot's text attachment shows right now (template filled in). */
  textContent(slot: Slot, att: Extract<Attachment, { type: "text" }>): string {
    return formatTemplate(this.textOverrides.get(slot.data.id) ?? att.text, this.textValues);
  }

  /** Box centre → world matrix of a text attachment. */
  textMatrix(slot: Slot, att: Extract<Attachment, { type: "text" }>): Affine {
    const r = att.rotation * DEG;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return multiply(slot.bone.world, { a: c, b: -s, c: s, d: c, x: att.x, y: att.y });
  }

  getAttachment(slot: Slot, name: string | null = slot.attachmentName): Attachment | null {
    if (name == null) return null;
    const id = slot.data.id;
    return this.skin?.attachments[id]?.[name] ?? defaultSkin(this.doc).attachments[id]?.[name] ?? null;
  }

  /** World-space vertices of a slot's region/mesh/path/bbox/shape/point attachment (bboxes and paths pose like meshes: weights, deform). */
  attachmentWorldVertices(slot: Slot, att: Attachment): Float32Array {
    const m = slot.bone.world;
    if (att.type === "region" || att.type === "sequence" || att.type === "text") {
      const hw = (att.width / 2) * (att.type === "text" ? 1 : att.scaleX);
      const hh = (att.height / 2) * (att.type === "text" ? 1 : att.scaleY);
      const cos = Math.cos(att.rotation * DEG);
      const sin = Math.sin(att.rotation * DEG);
      // TL, TR, BR, BL (y-up), skewed first (images can slant), then rotated.
      const corners = [-hw, hh, hw, hh, hw, -hh, -hw, -hh];
      const kx = att.type !== "text" && att.skewX ? Math.tan(att.skewX * DEG) : 0;
      const ky = att.type !== "text" && att.skewY ? Math.tan(att.skewY * DEG) : 0;
      if (kx || ky)
        for (let i = 0; i < 8; i += 2) {
          const x = corners[i];
          const y = corners[i + 1];
          corners[i] = x + kx * y;
          corners[i + 1] = y + ky * x;
        }
      const out = new Float32Array(8);
      for (let i = 0; i < 8; i += 2) {
        const lx = att.x + corners[i] * cos - corners[i + 1] * sin;
        const ly = att.y + corners[i] * sin + corners[i + 1] * cos;
        out[i] = m.a * lx + m.b * ly + m.x;
        out[i + 1] = m.c * lx + m.d * ly + m.y;
      }
      return out;
    }
    if (att.type === "mesh" || att.type === "path" || att.type === "boundingBox") {
      const n = att.vertices.length / 2;
      // A linked mesh that inherits deform uses its parent's deform keys (on this slot); its own keys otherwise.
      const linked = att.type === "mesh" && att.linked?.deform ? att.linked.mesh : null;
      const key = linked !== null && (slot.deform.has(linked) || slot.deformInfluences.has(linked)) ? linked : att.name;
      const deform = slot.deform.get(key);
      const out = new Float32Array(n * 2);
      if (att.weights) {
        const perInfluence = slot.deformInfluences.get(key);
        let k = 0;
        for (let v = 0; v < n; v++) {
          let wx = 0;
          let wy = 0;
          const dx = deform?.[v * 2] ?? 0;
          const dy = deform?.[v * 2 + 1] ?? 0;
          for (const inf of att.weights[v]) {
            const bm = this.boneById.get(inf.bone)?.world ?? m;
            const lx = inf.x + dx + (perInfluence?.[k] ?? 0);
            const ly = inf.y + dy + (perInfluence?.[k + 1] ?? 0);
            k += 2;
            wx += (bm.a * lx + bm.b * ly + bm.x) * inf.weight;
            wy += (bm.c * lx + bm.d * ly + bm.y) * inf.weight;
          }
          out[v * 2] = wx;
          out[v * 2 + 1] = wy;
        }
      } else {
        for (let v = 0; v < n; v++) {
          const lx = att.vertices[v * 2] + (deform?.[v * 2] ?? 0);
          const ly = att.vertices[v * 2 + 1] + (deform?.[v * 2 + 1] ?? 0);
          out[v * 2] = m.a * lx + m.b * ly + m.x;
          out[v * 2 + 1] = m.c * lx + m.d * ly + m.y;
        }
      }
      return out;
    }
    const local = att.type === "shape" ? shapeOutline(att) : att.type === "clipping" ? att.vertices : att.type === "outline" ? [] : [att.x, att.y];
    const out = new Float32Array(local.length);
    for (let i = 0; i < local.length; i += 2) {
      out[i] = m.a * local[i] + m.b * local[i + 1] + m.x;
      out[i + 1] = m.c * local[i] + m.d * local[i + 1] + m.y;
    }
    return out;
  }

  private shapeCache = new WeakMap<object, { key: string; indices: Uint16Array }>();

  /** Renderable geometry in draw order. */
  drawList(): DrawItem[] {
    const items: DrawItem[] = [];
    let clip: ClipRegion | null = null;
    let clipEnd: Id | null = null;
    const outlines: ActiveOutline[] = [];
    for (const slot of this.drawOrder) {
      // Slots on inactive (skin-only) bones are not drawn.
      const shown = slot.bone.active ? this.getAttachment(slot) : null;
      const first = items.length;
      // Attachment fade: the old attachment under the new one, alphas min(1, 2(1-p)) and min(1, 2p), so where both
      // cover the background never shows through; with only one of them, it fades linearly. Masks don't fade.
      const p = slot.fadeProgress;
      const old = p < 1 && slot.bone.active && slot.fadeFrom !== null ? this.getAttachment(slot, slot.fadeFrom) : null;
      const fading = p < 1 && slot.bone.active && old !== shown && old?.type !== "clipping" && shown?.type !== "clipping";
      const both = !!old && !!shown;
      const passes: [Attachment | null, number][] = fading ? [[old, both ? Math.min(1, 2 * (1 - p)) : 1 - p], [shown, both ? Math.min(1, 2 * p) : p]] : [[shown, 1]];
      for (const [att, fade] of passes) {
      const start = items.length;
      draw: if (att && fade > 0) {
      if (att.type === "clipping") {
        // One mask at a time (as in Spine): a mask inside another mask's range is ignored.
        if (!clip && att.vertices.length >= 6) {
          const key = att.vertices.join(",");
          let cached = this.clipCache.get(att);
          if (!cached || cached.key !== key) {
            cached = { key, indices: new Uint16Array(triangulate(att.vertices)) };
            this.clipCache.set(att, cached);
          }
          clip = { slot, polygon: this.attachmentWorldVertices(slot, att), indices: cached.indices, inverse: !!att.inverse };
          clipEnd = att.end;
        }
        break draw;
      }
      if (att.type === "outline") {
        outlines.push({ slot, att, fade, from: items.length, to: null });
        break draw;
      }
      if (att.type === "region" || att.type === "mesh") {
        const image = this.images.get(att.image) ?? null;
        const ac = parseHex(att.color);
        const color = mulColor(slot.color, ac);
        if (color[3] <= 0) break draw;
        let vertices = this.attachmentWorldVertices(slot, att);
        const packed = this.packed.get(att.image);
        let uvs: Float32Array;
        let indices: Uint16Array;
        if (att.type === "region") {
          uvs = packed ? packed.regionUvs : REGION_UVS;
          indices = REGION_INDICES;
          if (packed?.poly) {
            // Polygon packing: draw only the outline around the visible pixels.
            vertices = quadPoints(vertices, packed.poly.image);
            uvs = packed.poly.uvs;
            indices = packed.poly.indices;
          } else if (packed?.trim) vertices = trimQuad(vertices, packed.trim);
        } else {
          uvs = packed ? remapUvs(att.uvs, packed.map) : new Float32Array(att.uvs);
          indices = new Uint16Array(att.triangles);
        }
        const texture = packed ? packed.page : image;
        items.push({
          slot,
          attachment: att,
          image,
          texture,
          ...(packed ? { textureRect: packed.rect } : {}),
          vertices,
          uvs,
          indices,
          color,
          ...(att.type === "mesh" && att.colors?.length === vertices.length / 2 ? { colors: vertexColors(att.colors, color) } : {}),
          ...(slot.dark ? { dark: slot.dark } : {}),
          blend: slot.data.blend,
        });
      } else if (att.type === "sequence") {
        const item = this.sequenceItem(slot, att, this.sequenceFrame(slot, att));
        if (item) items.push(item);
      } else if (att.type === "particles") {
        const item = this.particleItem(slot, att);
        if (item) items.push(item);
      } else if (att.type === "text") {
        const color = slot.color;
        if (color[3] <= 0) break draw;
        items.push({
          slot,
          attachment: att,
          image: null,
          texture: null,
          vertices: this.attachmentWorldVertices(slot, att),
          uvs: REGION_UVS,
          indices: REGION_INDICES,
          color,
          blend: slot.data.blend,
          text: {
            content: this.textContent(slot, att),
            font: att.font,
            size: att.size,
            weight: att.weight,
            align: att.align,
            width: att.width,
            height: att.height,
            fill: parseHex(att.color),
            outline: att.outline && att.outlineWidth ? parseHex(att.outline) : null,
            outlineWidth: att.outlineWidth ?? 0,
            matrix: this.textMatrix(slot, att),
          },
        });
      } else if (att.type === "shape") {
        const outline = this.attachmentWorldVertices(slot, att);
        const key = `${att.shape}|${att.width}|${att.height}|${att.radius}|${att.points?.join(",")}`;
        let cached = this.shapeCache.get(att);
        if (!cached || cached.key !== key) {
          cached = { key, indices: new Uint16Array(triangulate(shapeOutline(att))) };
          this.shapeCache.set(att, cached);
        }
        const color = mulColor(slot.color, parseHex(att.fill));
        // Like every other attachment, a fully transparent shape isn't drawn (its stroke goes with it).
        if (color[3] <= 0 && !(att.stroke && (att.strokeWidth ?? 0) > 0 && mulColor(slot.color, parseHex(att.stroke))[3] > 0)) break draw;
        items.push({
          slot,
          attachment: att,
          image: null,
          texture: this.white?.page ?? null,
          vertices: outline,
          uvs: this.white ? fill2(outline.length, this.white.u, this.white.v) : new Float32Array(outline.length),
          indices: cached.indices,
          color,
          blend: slot.data.blend,
          ...(att.stroke && att.strokeWidth
            ? { stroke: { color: mulColor(slot.color, parseHex(att.stroke)), width: att.strokeWidth, outline } }
            : {}),
        });
      }
      }
      if (fade < 1) for (let i = start; i < items.length; i++) fadeItem(items[i], fade);
      }
      if (clip && clip.slot !== slot) for (let i = first; i < items.length; i++) items[i].clip = clip;
      if (clip && slot.data.id === clipEnd) {
        clip = null;
        clipEnd = null;
      }
      for (const o of outlines) if (o.to === null && o.slot !== slot && o.att.end === slot.data.id) o.to = items.length;
    }
    return outlines.length ? insertOutlines(items, outlines) : items;
  }

  private clipCache = new WeakMap<object, { key: string; indices: Uint16Array }>();

  private particleItem(slot: Slot, att: ParticlesAttachment): DrawItem | null {
    const em = this.emitters.get(slot.data.id);
    if (!em || em.data !== att || !em.alive) return null;
    const geo = em.geometry(this.particleFrac, slot.bone.world, slot.color);
    if (!geo.count) return null;
    let texture: TextureRef | null = null;
    let image: ImageAsset | null = null;
    let uvs = geo.uvs;
    let textureRect: DrawItem["textureRect"];
    if (att.look === "image") {
      image = (att.image && this.images.get(att.image)) || null;
      const packed = att.image ? this.packed.get(att.image) : undefined;
      if (packed) {
        texture = packed.page;
        textureRect = packed.rect;
        uvs = remapUvs(geo.uvs, packed.map);
      } else texture = image;
      if (!texture) return null;
    } else if (att.look === "square") {
      if (this.white) {
        texture = this.white.page;
        uvs = fill2(geo.uvs.length, this.white.u, this.white.v);
      }
    } else texture = { id: PARTICLE_DOT_TEXTURE, width: PARTICLE_DOT_SIZE, height: PARTICLE_DOT_SIZE };
    return {
      slot,
      attachment: att,
      image,
      texture,
      ...(textureRect ? { textureRect } : {}),
      vertices: geo.vertices,
      uvs,
      indices: geo.indices,
      color: slot.color,
      colors: geo.colors,
      blend: att.blend,
      particles: { look: att.look, count: geo.count },
    };
  }

  /** World polygon of the slot's bounding box: the active attachment if it is one, else the first bbox on the slot. */
  hitPolygon(slot: Slot): Float32Array | null {
    const att = this.hitAttachment(slot);
    if (!att) return null;
    if (att.type === "boundingBox") return this.boundingOutline(slot, att);
    if (att.type === "shape" || att.type === "clipping") return this.attachmentWorldVertices(slot, att);
    if (att.type === "region" || att.type === "sequence" || att.type === "text") return this.attachmentWorldVertices(slot, att);
    if (att.type === "mesh") {
      const v = this.attachmentWorldVertices(slot, att);
      return v.slice(0, att.hull * 2);
    }
    return null;
  }

  /**
   * The active bounding boxes in the current pose (world polygons, their AABB, point / segment / AABB / skeleton
   * overlap queries). A snapshot: take a new one, or call `update(skeleton)` on it, after the pose changes.
   */
  boundingBoxes(): SkeletonBounds {
    return new SkeletonBounds(this);
  }

  /** The attachment a slot's listeners hit-test: its current one, or else its bounding box in the skin. */
  private hitAttachment(slot: Slot): Attachment | null {
    let att = this.getAttachment(slot);
    if (!att || att.type !== "boundingBox") {
      const all = { ...defaultSkin(this.doc).attachments[slot.data.id], ...(this.skin?.attachments[slot.data.id] ?? {}) };
      att = Object.values(all).find((a) => a.type === "boundingBox") ?? att;
    }
    return att ?? null;
  }

  /**
   * World centre and radius of a bounding circle: the centre through the slot bone's world transform, the radius
   * scaled by √|det| of it (the bone's average scale).
   */
  boundingCircle(slot: Slot, att: BoundingBoxAttachment): [number, number, number] {
    const c = att.circle ?? { x: 0, y: 0, radius: 0 };
    const w = slot.bone.world;
    const [x, y] = apply(w, c.x, c.y);
    return [x, y, c.radius * Math.sqrt(Math.abs(w.a * w.d - w.b * w.c))];
  }

  /** World outline of a bounding box: its polygon, or a bounding circle as 32 points (for drawing and picking). */
  boundingOutline(slot: Slot, att: BoundingBoxAttachment): Float32Array {
    if (!att.circle) return this.attachmentWorldVertices(slot, att);
    const [cx, cy, r] = this.boundingCircle(slot, att);
    const out = new Float32Array(64);
    for (let i = 0; i < 32; i++) {
      const t = (i / 32) * Math.PI * 2;
      out[i * 2] = cx + Math.cos(t) * r;
      out[i * 2 + 1] = cy + Math.sin(t) * r;
    }
    return out;
  }

  hitTest(slot: Slot, x: number, y: number): boolean {
    if (!slot.bone.active) return false;
    const att = this.hitAttachment(slot);
    if (att?.type === "boundingBox" && att.circle) {
      const [cx, cy, r] = this.boundingCircle(slot, att);
      return (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r;
    }
    const poly = this.hitPolygon(slot);
    return !!poly && pointInPolygon(x, y, poly);
  }

  /** Axis-aligned bounds of everything drawn (world space). */
  bounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const add = (x: number, y: number) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    };
    for (const it of this.drawList()) for (let i = 0; i < it.vertices.length; i += 2) add(it.vertices[i], it.vertices[i + 1]);
    for (const b of this.bones) {
      add(b.world.x, b.world.y);
      const [ex, ey] = apply(b.world, b.data.length, 0);
      add(ex, ey);
    }
    return { minX, minY, maxX, maxY };
  }
}

const REGION_UVS = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
const REGION_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

const fill2 = (n: number, a: number, b: number) => {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    out[i] = a;
    out[i + 1] = b;
  }
  return out;
};

/**
 * Shrink a region quad (TL, TR, BR, BL, i.e. uv (0,0) (1,0) (1,1) (0,1)) to the trimmed part [u0, v0, u1, v1]
 * of its image, so no transparent margin is drawn and nothing outside the packed rect is sampled.
 */
function trimQuad(q: Float32Array, [u0, v0, u1, v1]: [number, number, number, number]): Float32Array {
  const ux = q[2] - q[0], uy = q[3] - q[1]; // TL -> TR
  const vx = q[6] - q[0], vy = q[7] - q[1]; // TL -> BL
  const at = (u: number, v: number) => [q[0] + ux * u + vx * v, q[1] + uy * u + vy * v];
  return new Float32Array([...at(u0, v0), ...at(u1, v0), ...at(u1, v1), ...at(u0, v1)]);
}

/** Points given in 0..1 image space (flat u,v pairs) placed on a region quad (TL, TR, BR, BL). */
function quadPoints(q: Float32Array, uv: Float32Array): Float32Array {
  const ux = q[2] - q[0], uy = q[3] - q[1];
  const vx = q[6] - q[0], vy = q[7] - q[1];
  const out = new Float32Array(uv.length);
  for (let i = 0; i < uv.length; i += 2) {
    out[i] = q[0] + ux * uv[i] + vx * uv[i + 1];
    out[i + 1] = q[1] + uy * uv[i] + vy * uv[i + 1];
  }
  return out;
}

const mulColor = (a: RGBA, b: RGBA): RGBA => [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3] * b[3]];

/** Parsed vertex colours, per colours array (ops replace the array rather than editing it in place). */
const parsedVertexColors = new WeakMap<readonly string[], Float32Array>();

/** A mesh's vertex colours (RGBA per vertex) multiplied by `tint` (slot × attachment colour). */
function vertexColors(hexes: readonly string[], tint: RGBA): Float32Array {
  let base = parsedVertexColors.get(hexes);
  if (!base) {
    base = new Float32Array(hexes.length * 4);
    hexes.forEach((h, i) => base!.set(parseHex(h), i * 4));
    parsedVertexColors.set(hexes, base);
  }
  const out = new Float32Array(base.length);
  for (let i = 0; i < base.length; i += 4) {
    out[i] = base[i] * tint[0];
    out[i + 1] = base[i + 1] * tint[1];
    out[i + 2] = base[i + 2] * tint[2];
    out[i + 3] = base[i + 3] * tint[3];
  }
  return out;
}

function wrap(d: number) {
  d %= 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}

/** Multiply a draw item's alpha by `k` (attachment fades). Colours are copied: some are shared with the slot. */
function fadeItem(item: DrawItem, k: number) {
  item.color = [item.color[0], item.color[1], item.color[2], item.color[3] * k];
  if (item.colors) {
    const c = item.colors.slice();
    for (let i = 3; i < c.length; i += 4) c[i] *= k;
    item.colors = c;
  }
  if (item.stroke) item.stroke = { ...item.stroke, color: [item.stroke.color[0], item.stroke.color[1], item.stroke.color[2], item.stroke.color[3] * k] };
  // Text multiplies its fill and outline by `color`, so fading `color` fades it.
}
