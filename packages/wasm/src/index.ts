import { type OpenBoneDocument, parseDocument } from "@openbone/core";
import { type AudioCommand, type Drawable, Emitter, type FiredEvent, type PlaybackState, type RenderItem } from "@openbone/runtime";
import type { NativeModule } from "../native/openbone.mjs";
import { Reader, readAudio, readClip, readEvent, readItem } from "./layout.ts";

export interface LoadOptions {
  /** false loads the smaller build without the script sandbox: documents play, their scripts don't run. Default true. */
  scripts?: boolean;
  /** Where the .wasm file is, when your bundler or server doesn't keep it next to its module. */
  wasmUrl?: string | URL;
  /** The .wasm file's bytes, instead of fetching them. */
  wasmBinary?: ArrayBuffer | Uint8Array;
}

/** Load the WebAssembly engine. Call it once and share the result: every document and instance lives in its memory. */
export async function loadOpenBone(opts: LoadOptions = {}): Promise<OpenBoneWasm> {
  const { default: create } = opts.scripts === false ? await import("../native/openbone-lite.mjs") : await import("../native/openbone.mjs");
  return new OpenBoneWasm(
    await create({
      ...(opts.wasmUrl ? { locateFile: () => String(opts.wasmUrl) } : {}),
      ...(opts.wasmBinary ? { wasmBinary: opts.wasmBinary } : {}),
    }),
  );
}

type InputValue = boolean | number | string;

type Events = {
  event: [FiredEvent];
  stateChange: [{ layer: string; from: string | null; to: string }];
  /** Sound commands; feed them to an audio backend. */
  audio: [AudioCommand];
  /** `ob.log` output and script errors. */
  log: [{ message: string; error: boolean }];
};

/** Bytes of the scratch block structs are read into (ob_draw_item is the largest). */
const SCRATCH = 512;

/** The loaded engine. */
export class OpenBoneWasm {
  /** Version of the C++ engine. */
  readonly version: string;
  /** Whether this build runs document scripts. */
  readonly hasScripts: boolean;
  /** @internal */ readonly r: Reader;
  /** @internal */ readonly scratch: number;
  /** @internal Instances by the id their callbacks carry. */
  readonly live = new Map<number, WasmInstance>();
  /** @internal */ readonly callbacks: { event: number; audio: number; state: number; log: number };
  private ids = 0;

  /** @internal Use `loadOpenBone`. */
  constructor(readonly m: NativeModule) {
    this.r = new Reader(m);
    this.scratch = m._malloc(SCRATCH);
    this.version = m.UTF8ToString(m._ob_version());
    this.hasScripts = m._ob_has_scripts() !== 0;
    const str = (p: number) => (p ? m.UTF8ToString(p) : null);
    this.callbacks = {
      event: m.addFunction((id, p) => this.live.get(id)?.queue("event", readEvent(this.r, p)), "vii"),
      audio: m.addFunction((id, p) => this.live.get(id)?.queue("audio", readAudio(this.r, p)), "vii"),
      state: m.addFunction((id, layer, from, to) => this.live.get(id)?.queue("stateChange", { layer: str(layer) ?? "", from: str(from), to: str(to) ?? "" }), "viiii"),
      log: m.addFunction((id, p, error) => this.live.get(id)?.queue("log", { message: str(p) ?? "", error: error !== 0 }), "viii"),
    };
  }

  /** Load a document: `.obone` / `.obonb` bytes, or an already parsed one. */
  load(source: Uint8Array | ArrayBuffer | OpenBoneDocument): WasmDocument {
    const given = source instanceof Uint8Array ? source : source instanceof ArrayBuffer ? new Uint8Array(source) : null;
    const doc = given ? parseDocument(given) : (source as OpenBoneDocument);
    const bytes = given ?? new TextEncoder().encode(JSON.stringify(doc));
    const p = this.m._malloc(bytes.length);
    this.m.HEAPU8.set(bytes, p);
    const handle = this.m._ob_document_load_memory(p, bytes.length);
    this.m._free(p);
    if (!handle) this.fail();
    if (doc.scripts.length && !this.hasScripts) console.warn(`OpenBone: "${doc.name}" has ${doc.scripts.length} script(s), which the build without scripts doesn't run.`);
    return new WasmDocument(this, doc, handle);
  }

  /** @internal */
  nextId(): number {
    return ++this.ids;
  }

  /** @internal Throw the engine's last error. */
  fail(): never {
    throw new Error(this.m.UTF8ToString(this.m._ob_last_error()) || "OpenBone: the call failed");
  }

  /** @internal Call `fn` with a C string (null stays NULL). */
  withString<T>(s: string | null | undefined, fn: (ptr: number) => T): T {
    if (s === null || s === undefined) return fn(0);
    const p = this.m.stringToNewUTF8(s);
    try {
      return fn(p);
    } finally {
      this.m._free(p);
    }
  }
}

/** A document in the engine's memory. Create as many instances from it as you like. */
export class WasmDocument {
  /** @internal */
  constructor(
    readonly engine: OpenBoneWasm,
    /** The parsed document (sizes, textures, names…). Changing it does not change what plays. */
    readonly doc: OpenBoneDocument,
    private handle: number,
  ) {}

  createInstance(): WasmInstance {
    if (!this.handle) throw new Error("OpenBone: the document was disposed");
    const p = this.engine.m._ob_instance_create(this.handle, 1);
    return p ? new WasmInstance(this.engine, this.doc, p) : this.engine.fail();
  }

  /** Free the document. Its instances keep playing until they are disposed too. */
  dispose() {
    if (this.handle) this.engine.m._ob_document_free(this.handle);
    this.handle = 0;
  }
}

/**
 * One skeleton playing animations or a state machine: the WebAssembly counterpart of `OpenBoneInstance`. Renderers that
 * take a `Drawable` (`@openbone/render-webgl`) draw it directly. Call `dispose()` when done: the garbage collector
 * doesn't free WebAssembly memory.
 */
export class WasmInstance extends Emitter<Events> implements Drawable {
  private pending: (() => void)[] = [];
  private names = new Map<number, string>();
  private slots = new Map<string, RenderItem["slot"]>();
  private id: number;

  /** @internal Use `WasmDocument.createInstance`. */
  constructor(
    private engine: OpenBoneWasm,
    readonly doc: OpenBoneDocument,
    private handle: number,
  ) {
    super();
    this.id = engine.nextId();
    engine.live.set(this.id, this);
    const { m, callbacks: cb } = engine;
    m._ob_instance_set_event_callback(handle, cb.event, this.id);
    m._ob_instance_set_audio_callback(handle, cb.audio, this.id);
    m._ob_instance_set_state_callback(handle, cb.state, this.id);
    m._ob_instance_set_log_callback(handle, cb.log, this.id);
  }

  /** @internal Callbacks arrive in the middle of a native call; listeners run right after it, in order. */
  queue<K extends keyof Events>(type: K, ...args: Events[K]) {
    this.pending.push(() => this.emit(type, ...args));
  }

  private get p(): number {
    if (!this.handle) throw new Error("OpenBone: the instance was disposed");
    return this.handle;
  }

  private flush() {
    while (this.pending.length) {
      const list = this.pending;
      this.pending = [];
      for (const fn of list) fn();
    }
  }

  /** Run a native call that returns 0 on failure, then the listeners it woke. */
  private call(fn: () => number) {
    const ok = fn();
    if (!ok) this.engine.fail();
    this.flush();
  }

  /** Play an animation on a track (stops a state machine). `mix`: cross-fade seconds, default 0.2. */
  play(animation: string, loop = true, track = 0, mix = -1) {
    this.call(() => this.engine.withString(animation, (s) => this.engine.m._ob_instance_play_mix(this.p, s, +loop, track, mix)));
  }

  /** Queue an animation after the current one ends (or after `delay` seconds when above 0). */
  queueAnimation(animation: string, loop = true, track = 0, delay = 0) {
    this.call(() => this.engine.withString(animation, (s) => this.engine.m._ob_instance_queue(this.p, s, +loop, track, delay)));
  }

  /** Start a state machine by name or id (default: the first). */
  useStateMachine(name?: string) {
    this.call(() => this.engine.withString(name, (s) => this.engine.m._ob_instance_use_state_machine(this.p, s)));
  }

  setInput(name: string, value: InputValue) {
    const { m } = this.engine;
    this.call(() =>
      this.engine.withString(name, (s) => {
        if (typeof value === "boolean") return m._ob_instance_set_bool(this.p, s, +value);
        if (typeof value === "number") return m._ob_instance_set_number(this.p, s, value);
        return this.engine.withString(value, (v) => m._ob_instance_set_string(this.p, s, v));
      }),
    );
  }

  /** A state machine input's value, or undefined when there is no such input. */
  getInput(name: string): InputValue | undefined {
    const { m, r, scratch } = this.engine;
    if (!this.engine.withString(name, (s) => m._ob_instance_get_input(this.p, s, scratch))) return undefined;
    switch (r.i32(scratch)) {
      case 1:
        return r.i32(scratch + 4) !== 0;
      case 2:
        return r.f64(scratch + 8);
      case 3:
        return r.str(scratch + 16) ?? "";
    }
    return undefined;
  }

  fire(trigger: string) {
    this.call(() => this.engine.withString(trigger, (s) => this.engine.m._ob_instance_fire(this.p, s)));
  }

  /** Active state per state machine layer ("exit", a state name, or null). */
  get activeStates(): Record<string, string | null> {
    const { m, r, scratch } = this.engine;
    const out: Record<string, string | null> = {};
    const n = m._ob_instance_layer_count(this.p);
    for (let i = 0; i < n; i++) if (m._ob_instance_active_state(this.p, i, scratch, scratch + 4)) out[r.str(scratch) ?? ""] = r.str(scratch + 4);
    return out;
  }

  /** Pointer in skeleton space (y-up); see `artboardToSkeleton`. The next `advance` handles it. */
  pointer(type: "down" | "up" | "move", x: number, y: number) {
    this.engine.m._ob_instance_pointer(this.p, type === "down" ? 0 : type === "up" ? 1 : 4, x, y);
  }

  /** Convert artboard pixel coordinates (y-down, origin top-left) to skeleton space. */
  artboardToSkeleton(px: number, py: number): [number, number] {
    return [px - this.doc.originX, this.doc.originY - py];
  }

  /** A skin or skin set by name or id; null for none. */
  setSkin(skin: string | null) {
    this.call(() => this.engine.withString(skin, (s) => this.engine.m._ob_instance_set_skin(this.p, s)));
  }

  /** Fixed text (or a {template}) for a slot's text attachment; null goes back to its own text. */
  setText(slot: string, text: string | null) {
    this.call(() => this.engine.withString(slot, (s) => this.engine.withString(text, (t) => this.engine.m._ob_instance_set_text(this.p, s, t))));
  }

  /** Place the skeleton (applied to its root bones by the next `advance`). */
  setTransform(x: number, y: number, scaleX = 1, scaleY = scaleX) {
    this.engine.m._ob_instance_set_transform(this.p, x, y, scaleX, scaleY);
  }

  /** Step time by `dt` seconds and pose the skeleton. */
  advance(dt: number) {
    this.engine.m._ob_instance_advance(this.p, dt);
    this.flush();
  }

  /** A bone's world matrix (x' = a·x + b·y + x, y' = c·x + d·y + y), or null when there is no such bone. */
  bone(name: string): { a: number; b: number; c: number; d: number; x: number; y: number; active: boolean } | null {
    const { m, r, scratch } = this.engine;
    const i = this.engine.withString(name, (s) => m._ob_instance_find_bone(this.p, s));
    if (i < 0 || !m._ob_instance_bone(this.p, i, scratch)) return null;
    const f = (k: number) => r.f64(scratch + 16 + k * 8);
    return { a: f(0), b: f(1), c: f(2), d: f(3), x: f(4), y: f(5), active: r.i32(scratch + 64) !== 0 };
  }

  /** Bounds of the drawn geometry and bones, in skeleton space. */
  bounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    const { m, r, scratch } = this.engine;
    m._ob_instance_bounds(this.p, scratch);
    return { minX: r.f64(scratch), minY: r.f64(scratch + 8), maxX: r.f64(scratch + 16), maxY: r.f64(scratch + 24) };
  }

  /**
   * What to draw, back to front. The arrays are views of the engine's memory: use them before the next call into the
   * engine (any instance), or copy them.
   */
  drawList(): RenderItem[] {
    const { m, r, scratch } = this.engine;
    const n = m._ob_instance_update_draw_list(this.p);
    const clips: NonNullable<RenderItem["clip"]>[] = [];
    const clipCount = m._ob_instance_clip_count(this.p);
    for (let i = 0; i < clipCount; i++) if (m._ob_instance_clip(this.p, i, scratch)) clips.push(readClip(r, scratch));
    const items: RenderItem[] = [];
    for (let i = 0; i < n; i++) if (m._ob_instance_draw_item(this.p, i, scratch)) items.push(readItem(r, scratch, this.name, this.slot, clips));
    return items;
  }

  /** Decode a name once per `key` (see `readItem`); a key of 0 is not cached. */
  private name = (ptr: number, key = ptr): string => {
    if (!key) return this.engine.m.UTF8ToString(ptr);
    let s = this.names.get(key);
    if (s === undefined) this.names.set(key, (s = this.engine.m.UTF8ToString(ptr)));
    return s;
  };

  private slot = (name: string): RenderItem["slot"] => {
    let s = this.slots.get(name);
    if (!s) this.slots.set(name, (s = { name, data: this.doc.skeleton.slots.find((d) => d.name === name) ?? { id: name } }));
    return s;
  };

  /** Mute (default), unmute or toggle a bus by name or id, or the master with null. Returns the new state, or null when there is no such bus. */
  setBusMuted(bus: string | null, muted: boolean | "toggle" = true): boolean | null {
    const v = this.engine.withString(bus, (s) => this.engine.m._ob_instance_set_bus_muted(this.p, s, muted === "toggle" ? -1 : +muted));
    this.flush();
    return v < 0 ? null : v !== 0;
  }

  /** The playback state as plain JSON, the same in every OpenBone runtime. */
  saveState(): PlaybackState {
    const s = this.engine.m._ob_instance_save_state(this.p);
    return s ? (JSON.parse(this.engine.m.UTF8ToString(s)) as PlaybackState) : this.engine.fail();
  }

  restoreState(state: PlaybackState) {
    this.call(() => this.engine.withString(JSON.stringify(state), (s) => this.engine.m._ob_instance_restore_state(this.p, s)));
  }

  /** A second instance at exactly the same point of its playback (listeners are not copied). */
  clone(): WasmInstance {
    const p = this.engine.m._ob_instance_clone(this.p);
    return p ? new WasmInstance(this.engine, this.doc, p) : this.engine.fail();
  }

  /** Free the instance's memory. */
  dispose() {
    if (this.handle) this.engine.m._ob_instance_free(this.handle);
    this.handle = 0;
    this.pending = [];
    this.engine.live.delete(this.id);
  }
}
