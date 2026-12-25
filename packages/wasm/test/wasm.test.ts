import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDocument } from "@openbone/core";
import { type DrawItem, OpenBoneInstance, type RenderItem } from "@openbone/runtime";
import { createQuickJsHost } from "@openbone/scripting";
import { beforeAll, describe, expect, it } from "vitest";
import { type OpenBoneWasm, type WasmInstance, loadOpenBone } from "../src/index.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
// The .wasm files are built (`pnpm --filter @openbone/wasm build:native`), not committed. CI builds them and sets
// OPENBONE_WASM=required, so the tests can't be skipped there unnoticed.
const built = existsSync(new URL("../native/openbone.wasm", import.meta.url));
if (!built && process.env.OPENBONE_WASM === "required") throw new Error("packages/wasm/native is not built");

const near = (got: ArrayLike<number>, want: ArrayLike<number>, tol: number, what: string) => {
  if (got.length !== want.length) throw new Error(`${what}: ${got.length} values, expected ${want.length}`);
  for (let i = 0; i < want.length; i++) if (!(Math.abs(got[i] - want[i]) <= tol)) throw new Error(`${what}[${i}]: ${got[i]}, expected ${want[i]}`);
};

function sameItems(got: RenderItem[], want: DrawItem[], where: string) {
  expect(got.map((i) => `${i.slot.data.id}/${i.attachment.name}`), where).toEqual(want.map((i) => `${i.slot.data.id}/${i.attachment.name}`));
  want.forEach((w, k) => {
    const g = got[k];
    const at = `${where} ${w.slot.name}`;
    near(g.vertices, w.vertices, 0.01, `${at} vertices`);
    near(g.uvs, w.uvs, 1e-5, `${at} uvs`);
    near(g.indices, w.indices, 0, `${at} indices`);
    near(g.color, w.color, 1e-4, `${at} color`);
    near(g.colors ?? [], w.colors ?? [], 1e-3, `${at} colors`);
    near((g.dark ?? [0, 0, 0]).slice(0, 3), (w.dark ?? [0, 0, 0]).slice(0, 3), 1e-4, `${at} dark`);
    expect(g.texture && { ...g.texture }, at).toEqual(w.texture && { id: w.texture.id, width: w.texture.width, height: w.texture.height });
    expect(g.blend, at).toBe(w.blend);
    expect(!!g.clip, at).toBe(!!w.clip);
    if (g.clip && w.clip) {
      near(g.clip.polygon, w.clip.polygon, 0.01, `${at} clip`);
      near(g.clip.indices, w.clip.indices, 0, `${at} clip indices`);
      expect(g.clip.inverse, at).toBe(w.clip.inverse);
    }
    expect(!!g.stroke, at).toBe(!!w.stroke);
    if (g.stroke && w.stroke) near([...g.stroke.color, g.stroke.width], [...w.stroke.color, w.stroke.width], 1e-4, `${at} stroke`);
    expect(!!g.text, at).toBe(!!w.text);
    if (g.text && w.text) {
      const { matrix: gm, fill: gf, outline: go, ...gt } = g.text;
      const { matrix: wm, fill: wf, outline: wo, ...wt } = w.text;
      expect(gt, at).toEqual(wt);
      near([gm.a, gm.b, gm.c, gm.d, gm.x, gm.y], [wm.a, wm.b, wm.c, wm.d, wm.x, wm.y], 0.01, `${at} text matrix`);
      near([...gf, ...(go ?? [])], [...wf, ...(wo ?? [])], 1e-4, `${at} text colours`);
    }
  });
}

describe.skipIf(!built)("@openbone/wasm", () => {
  let ob: OpenBoneWasm;
  let scriptHost: Awaited<ReturnType<typeof createQuickJsHost>>;
  beforeAll(async () => {
    ob = await loadOpenBone();
    scriptHost = await createQuickJsHost();
  });

  const files = [
    ...readdirSync(`${root}examples`).filter((f) => f.endsWith(".obone")).map((f) => `examples/${f}`),
    ...readdirSync(`${root}conformance/fixtures`).filter((f) => f.endsWith(".obone")).map((f) => `conformance/fixtures/${f}`),
  ];
  it.each(files)("draws %s like the TypeScript runtime", (file) => {
    const bytes = new Uint8Array(readFileSync(root + file));
    const doc = parseDocument(bytes);
    const loaded = ob.load(bytes);
    const play = (name: string, start: (i: OpenBoneInstance | WasmInstance) => void) => {
      const ts = new OpenBoneInstance(doc, { scriptHost });
      const wasm = loaded.createInstance();
      const log = { ts: [] as string[], wasm: [] as string[] };
      ts.on("event", (e) => log.ts.push(`event ${e.name} ${e.int} ${e.string}`));
      wasm.on("event", (e) => log.wasm.push(`event ${e.name} ${e.int} ${e.string}`));
      ts.on("audio", (c) => log.ts.push(`audio ${c.type} ${"sound" in c ? c.sound : ""}`));
      wasm.on("audio", (c) => log.wasm.push(`audio ${c.type} ${"sound" in c ? c.sound : ""}`));
      start(ts);
      start(wasm);
      for (let f = 0; f <= 60; f++) {
        for (const i of [ts, wasm]) {
          if (f === 20) i.pointer("down", 0, 60);
          if (f === 24) i.pointer("up", 0, 60);
          i.advance(f ? 1 / 60 : 0);
        }
        if (f % 10 === 0) sameItems(wasm.drawList(), ts.drawList(), `${name} frame ${f}`);
      }
      expect(log.wasm.sort(), name).toEqual(log.ts.sort());
      ts.dispose();
      wasm.dispose();
    };
    for (const a of doc.animations.slice(0, 4)) play(a.name, (i) => void i.play(a.name));
    for (const sm of doc.stateMachines) play(sm.name, (i) => void i.useStateMachine(sm.name));
    loaded.dispose();
  });

  const knight = () => ob.load(new Uint8Array(readFileSync(`${root}examples/knight.obone`)));

  it("runs a state machine: inputs, triggers, states and events", () => {
    const doc = knight();
    const k = doc.createInstance();
    k.useStateMachine("knight");
    const states: string[] = [];
    k.on("stateChange", (s) => states.push(s.to));
    k.setInput("walk", true);
    expect(k.getInput("walk")).toBe(true);
    expect(k.getInput("nope")).toBeUndefined();
    k.fire("attack");
    for (let i = 0; i < 30; i++) k.advance(1 / 60);
    expect(states.length).toBeGreaterThan(0);
    expect(Object.values(k.activeStates)).toContain(states.at(-1));
    expect(k.bone("head")!.active).toBe(true);
    expect(k.bone("nope")).toBeNull();
    const b = k.bounds();
    expect(b.maxX).toBeGreaterThan(b.minX);
    k.dispose();
    doc.dispose();
  });

  it("reports errors, and refuses disposed objects", () => {
    expect(() => ob.load(new TextEncoder().encode("{}"))).toThrow();
    const doc = knight();
    const k = doc.createInstance();
    expect(() => k.play("no such animation")).toThrow(/no such animation/);
    expect(() => k.useStateMachine("nope")).toThrow(/nope/);
    doc.dispose();
    k.play("walk");
    k.advance(0.1); // instances outlive their document
    expect(k.drawList().length).toBeGreaterThan(0);
    k.dispose();
    k.dispose();
    expect(() => k.advance(0.1)).toThrow(/disposed/);
    expect(() => doc.createInstance()).toThrow(/disposed/);
  });

  it("runs listeners after the call, so they may use the engine or throw", () => {
    const doc = knight();
    const k = doc.createInstance();
    k.useStateMachine("knight");
    k.on("stateChange", () => {
      k.drawList();
      throw new Error("from a listener");
    });
    k.fire("attack");
    expect(() => {
      for (let i = 0; i < 30; i++) k.advance(1 / 60);
    }).toThrow("from a listener");
    k.advance(1 / 60);
    k.dispose();
    doc.dispose();
  });

  it("shares playback states with the TypeScript runtime, and clones", () => {
    const doc = knight();
    const a = doc.createInstance();
    a.play("walk");
    for (let i = 0; i < 25; i++) a.advance(1 / 60);
    const b = a.clone();
    const ts = new OpenBoneInstance(doc.doc, { scriptHost });
    ts.restoreState(a.saveState());
    for (const i of [a, b, ts]) for (let f = 0; f < 10; f++) i.advance(1 / 60);
    sameItems(a.drawList(), ts.drawList(), "restored in TypeScript");
    sameItems(b.drawList(), ts.drawList(), "cloned");
    for (const i of [a, b, ts, doc]) i.dispose();
  });

  it("keeps its memory steady when instances come and go", () => {
    const doc = knight();
    const cycle = () => {
      const list = Array.from({ length: 50 }, () => doc.createInstance());
      for (const i of list) {
        i.useStateMachine();
        i.advance(1 / 60);
        i.drawList();
        i.dispose();
      }
    };
    cycle();
    const before = ob.m.HEAPU8.length;
    for (let i = 0; i < 10; i++) cycle();
    expect(ob.m.HEAPU8.length).toBe(before);
    expect(ob.live.size).toBe(0);
    doc.dispose();
  });

  it("has a smaller build without scripts", async () => {
    const lite = await loadOpenBone({ scripts: false });
    expect([ob.hasScripts, lite.hasScripts]).toEqual([true, false]);
    expect(lite.version).toBe(ob.version);
    const doc = lite.load(new Uint8Array(readFileSync(`${root}examples/windswept.obone`)));
    const i = doc.createInstance();
    i.useStateMachine();
    i.advance(0.5);
    expect(i.drawList().length).toBeGreaterThan(0);
  });
});
