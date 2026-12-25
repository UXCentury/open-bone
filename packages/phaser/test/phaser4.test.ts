import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GEOMETRY_CASES, type GeometryCase, type RefDraw, flatten, installFakeOffscreenCanvas, webglReference } from "../../engine-kit/test/reference.ts";
import { makeObject, pointerEvents, unpack } from "./helpers.ts";

vi.mock("phaser", () => import("./phaser4-stub.ts"));
const mod = await import("../src/index.ts");
const { PHASER_MAJOR, RENDER_NODE } = mod;

let restore = () => {};
beforeAll(() => void (restore = installFakeOffscreenCanvas()));
afterAll(() => restore());

const GL = { ONE: 1, FUNC_ADD: 2, ALWAYS: 0x207, EQUAL: 0x202, KEEP: 0x1e00, REPLACE: 0x1e01, STENCIL_BUFFER_BIT: 0x400 };
const NORMAL_STENCIL = { enabled: false, func: { func: GL.ALWAYS, ref: 0, mask: 0xff }, op: { fail: GL.KEEP, zfail: GL.KEEP, zpass: GL.KEEP }, clear: 0, writeMask: 0xff };

interface State {
  stencil?: { enabled: boolean; func: { func: number; ref: number } };
  colorWritemask?: boolean[];
}
interface Vert {
  stencil: boolean;
  v: number[];
  tex: unknown;
  ctx: FakeContext;
}
interface Node {
  name: string;
  instanceCount: number;
  floatsPerInstance: number;
  indices: Uint16Array;
  config: { indicesPerInstance: number; shaderAdditions: { name: string; tags?: string[] }[] };
  vertexBufferLayout: { buffer: { viewF32: Float32Array; viewU32: Uint32Array } };
  batchEntries: { start: number; count: number; texture: unknown[] }[];
  run(ctx: unknown): void;
}

class FakeContext {
  blendMode = 0;
  alphaStrategy = "keep";
  useCanvas = true;
  camera = { alpha: 1, roundPixels: false, addToRenderList() {} };
  state: State;
  clears: { bits: number; state: State }[] = [];
  used = 0;
  released = 0;
  constructor(
    private log: FakeLog,
    state: State,
  ) {
    this.state = structuredClone(state);
  }
  getClone() {
    const c = new FakeContext(this.log, this.state);
    c.blendMode = this.blendMode;
    this.log.contexts.push(c);
    return c;
  }
  setBlendMode(m: number) {
    this.blendMode = m;
  }
  use() {
    this.log.finish();
    this.used++;
  }
  release() {
    this.log.finish();
    this.released++;
  }
  clear(bits: number) {
    this.log.finish();
    this.clears.push({ bits, state: structuredClone(this.state) });
  }
}

interface FakeLog {
  contexts: FakeContext[];
  finish(): void;
}

/**
 * A Phaser 4 WebGL renderer: a RenderNodeManager that builds nodes on demand and runs the current batch node when
 * another one starts or the batch is finished, and a recording `gl` that only answers constants (the v4 path must
 * not call it). Each run decodes the node's triangle strip, dropping degenerate triangles, as WebGL would draw it.
 */
function fakeRenderer(legacy = false) {
  const verts: Vert[] = [];
  const glCalls: string[] = [];
  const gl = new Proxy(GL as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => void glCalls.push(String(k))),
  });
  const ctors = new Map<string, new (m: unknown) => Node>();
  const nodes = new Map<string, Node>();
  const runs: { node: string; ctx: FakeContext }[] = [];
  let current: Node | null = null;
  let currentCtx: unknown = null;
  const manager = {
    hasNode: (n: string) => ctors.has(n) || nodes.has(n),
    addNodeConstructor(n: string, c: new (m: unknown) => Node) {
      if (ctors.has(n)) throw new Error(`node ${n} exists`);
      ctors.set(n, c);
    },
    getNode(n: string) {
      if (!nodes.has(n) && ctors.has(n)) nodes.set(n, new (ctors.get(n)!)(manager));
      return nodes.get(n) ?? null;
    },
    setCurrentBatchNode(node: Node, ctx: unknown) {
      if (current !== node) {
        current?.run(currentCtx);
        current = node;
        currentCtx = ctx;
      }
    },
    finishBatch() {
      const n = current;
      current = null;
      n?.run(currentCtx);
    },
    onRun(node: Node, ctx: FakeContext) {
      runs.push({ node: node.name, ctx });
      const per = node.config.indicesPerInstance;
      const strip = Array.from(node.indices.subarray(0, node.instanceCount * per));
      const words = node.floatsPerInstance / 3;
      const { viewF32: f, viewU32: u } = node.vertexBufferLayout.buffer;
      const texOf = (datum: number, instance: number) => node.batchEntries.find((e) => instance >= e.start && instance < e.start + e.count)!.texture[datum];
      for (let k = 0; k + 2 < strip.length; k++) {
        const tri = strip.slice(k, k + 3);
        if (new Set(tri).size < 3) continue;
        for (const i of tri) {
          const o = i * words;
          verts.push({
            stencil: ctx.state.colorWritemask?.[0] === false,
            tex: texOf(f[o + 4], Math.floor(i / 3)),
            ctx,
            v: [f[o], -f[o + 1], f[o + 2], 1 - f[o + 3], ...unpack(u[o + 5]), ...unpack(u[o + 6]).slice(0, 3)],
          });
        }
      }
    },
  };
  const blendModes = Array.from({ length: 18 }, (_, i) => i);
  const glWrapperUpdates: object[] = [];
  const renderer = {
    gl,
    whiteTexture: { key: "white" },
    renderNodes: manager,
    blendModes,
    // Phaser 4.0's addBlendMode returns one less than the new index.
    addBlendMode: () => blendModes.push(blendModes.length) - 2,
    glWrapper: { update: (s: object) => void glWrapperUpdates.push(s) },
  };
  const log: FakeLog = { contexts: [], finish: () => manager.finishBatch() };
  const base = new FakeContext(log, legacy ? {} : { stencil: NORMAL_STENCIL, colorWritemask: [true, true, true, true] });
  return { renderer, base, log, verts, runs, glCalls, nodes, glWrapperUpdates };
}

const make = (c: Pick<GeometryCase, "file" | "doc" | "atlas" | "setup">) => makeObject(mod, c);
type Stepper = { renderWebGLStep(renderer: unknown, obj: unknown, ctx: unknown): void };
/** Draw the object the way Phaser 4 does: through its render steps, with no `this`. */
const draw = (obj: ReturnType<typeof make>["obj"], f: ReturnType<typeof fakeRenderer>) => {
  const step = (obj as unknown as Stepper).renderWebGLStep;
  step(f.renderer, obj, f.base);
};

it("detects Phaser 4", () => expect(PHASER_MAJOR).toBe(4));

describe("Phaser 4 geometry matches render-webgl", () => {
  for (const c of GEOMETRY_CASES)
    it(c.name, () => {
      const { obj } = make(c);
      const f = fakeRenderer();
      draw(obj, f);
      const ref = flatten(webglReference(obj.skeleton));
      const flat = flatten(f.verts.map((x): RefDraw => ({ stencil: x.stencil, verts: [x.v] })));
      expect(flat.length).toBe(ref.length);
      // Stencil flag and positions exactly; uvs (flipped for GL orientation and back) to float precision; light and
      // dark colours within Phaser's 8-bit tint.
      expect(flat.map((v) => v.slice(0, 3))).toEqual(ref.map((v) => v.slice(0, 3)));
      for (let i = 0; i < ref.length; i++) {
        for (let k = 3; k < 5; k++) expect(Math.abs(flat[i][k] - ref[i][k])).toBeLessThanOrEqual(2e-3);
        for (let k = 5; k < 12; k++) expect(Math.abs(flat[i][k] - Math.min(1, Math.max(0, ref[i][k])))).toBeLessThanOrEqual(1 / 255 + 1e-3);
      }
      expect(obj.batches).toBe(webglReference(obj.skeleton).filter((d) => !d.stencil).length);
      expect(f.glCalls).toEqual([]);
      // Every context made for blend modes or stencils is given back.
      for (const c of f.log.contexts) expect([c.used, c.released]).toEqual([1, 1]);
    });
});

describe("Phaser 4 object", () => {
  it("draws through the OpenBone render node, registered once", () => {
    const { obj } = make({ file: "knight.obone" });
    const f = fakeRenderer();
    draw(obj, f);
    draw(obj, f);
    expect([...f.nodes.keys()]).toEqual([RENDER_NODE]);
    expect(new Set(f.runs.map((r) => r.node))).toEqual(new Set([RENDER_NODE]));
    const node = f.nodes.get(RENDER_NODE)!;
    // Texture selection comes from Phaser's own additions, so multi-texturing and their tags keep working.
    expect(node.config.shaderAdditions.map((a) => a.tags?.[0])).toEqual(["TEXCOORD", "TexCount", "TEXTURE", "TINT"]);
    // Plain knight: one context (the one Phaser passed in), no clones.
    expect(f.log.contexts).toEqual([]);
  });

  it("joins triangles into one strip with degenerate triangles only between them", () => {
    const { obj } = make({ file: "knight.obone" });
    const f = fakeRenderer();
    draw(obj, f);
    const node = f.nodes.get(RENDER_NODE)!;
    expect(Array.from(node.indices.subarray(0, 12))).toEqual([0, 0, 1, 2, 2, 2, 3, 3, 4, 5, 5, 5]);
  });

  it("sets each batch's texture and blend mode", () => {
    const { obj } = make({ file: "campfire.obone" });
    const f = fakeRenderer();
    draw(obj, f);
    const batches = obj.currentBatches();
    const additive = f.renderer.blendModes.length - 1;
    // Blend per drawn (not stencil) vertex run, collapsed, matches the batches' blend modes collapsed.
    const collapse = (xs: number[]) => xs.filter((x, i) => i === 0 || x !== xs[i - 1]);
    const drawn = f.verts.filter((v) => !v.stencil);
    expect(collapse(drawn.map((v) => v.ctx.blendMode))).toEqual(collapse(batches.map((b) => (b.blend === "additive" ? additive : 0))));
    expect(new Set(drawn.map((v) => (v.tex as { key: string }).key)).size).toBeGreaterThan(2);
  });

  it("clips with stencil state on the drawing context", () => {
    const { obj } = make({ file: "campfire.obone" });
    const f = fakeRenderer();
    draw(obj, f);
    const writes = f.log.contexts.filter((c) => c.state.colorWritemask?.[0] === false);
    expect(writes.length).toBeGreaterThan(0);
    for (const w of writes) {
      expect(w.state.stencil).toMatchObject({ enabled: true, func: { func: GL.ALWAYS, ref: 1 }, op: { zpass: GL.REPLACE } });
      expect(w.clears.map((c) => c.bits)).toEqual([GL.STENCIL_BUFFER_BIT]);
    }
    const masked = f.verts.filter((v) => !v.stencil && v.ctx.state.stencil?.enabled);
    expect(masked.length).toBeGreaterThan(0);
    for (const v of masked) expect(v.ctx.state.stencil).toMatchObject({ func: { func: GL.EQUAL, ref: 1 } });
    expect(f.glWrapperUpdates).toEqual([]);
    // Phaser 4.3's own contexts draw only where the stencil is 0: the mask is cleared again when it ends.
    const lastMasked = f.log.contexts.indexOf(masked.at(-1)!.ctx as never);
    const drawnInto = new Set<unknown>(f.verts.map((v) => v.ctx));
    const clearing = f.log.contexts.findIndex((c, i) => i > lastMasked && c.clears.length > 0 && !drawnInto.has(c));
    expect(clearing).toBe(lastMasked + 1);
  });

  it("undoes its stencil state by hand on Phaser 4.0 (contexts without stencil state)", () => {
    const { obj } = make({ file: "campfire.obone" });
    const f = fakeRenderer(true);
    draw(obj, f);
    const { writeMask: _, ...off } = NORMAL_STENCIL;
    expect(f.glWrapperUpdates).toEqual([{ stencil: off, colorWritemask: [true, true, true, true] }]);
  });

  it("draws dark and plain triangles in the same node, dark colour per vertex", () => {
    const f = fakeRenderer();
    const { obj } = make({ file: "", doc: GEOMETRY_CASES.at(-1)!.doc });
    draw(obj, f);
    expect(new Set(f.runs.map((r) => r.node))).toEqual(new Set([RENDER_NODE]));
    // Fixture: the first slot's dark colour is red.
    expect(f.verts[0].v.slice(8)).toEqual([1, 0, 0]);
  });

  it("maps scene pointer events into skeleton space", () => {
    expect(pointerEvents(mod)).toEqual([
      ["down", 10, 30],
      ["move", -1e9, -1e9],
    ]);
  });
});
