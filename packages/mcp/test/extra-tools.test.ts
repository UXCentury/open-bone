import { cpSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { deserialize, deserializeBinary } from "@openbone/core";
import { describe, expect, it } from "vitest";
import { findFfmpeg } from "../src/media.ts";
import { createServer } from "../src/index.ts";

const examples = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../examples");

/** A temp copy of the examples (projects autosave after every edit). */
function sandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), "ob-extra-"));
  for (const f of ["knight.obone", "robot.obone", "walker.obone"]) cpSync(path.join(examples, f), path.join(dir, f));
  cpSync(path.join(examples, "assets"), path.join(dir, "assets"), { recursive: true });
  return dir;
}

async function connect() {
  const { server } = createServer({ bridge: false } as never);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { type: string; text?: string }[] };
    if (r.isError) throw new Error(r.content[0].text);
    return r.content[0].text ?? "";
  };
  return { client, call };
}

describe("extra MCP tools", () => {
  it("lists the new tools", async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of ["export_file", "trace_mesh", "lip_sync", "pose_bones", "get_stats", "smooth_weights", "prune_weights", "add_slider", "bake_constraints", "smooth_keys", "lock_feet", "find_loop", "add_marker", "sync_loop", "stagger_keys", "crop_animation", "retarget_animations"]) expect(names).toContain(n);
  });

  it("exports every format", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "robot.obone") });
    const magic = (file: string, n = 4) => readFileSync(file).subarray(0, n);
    const out = (name: string) => path.join(dir, name);
    const cases: [string, Record<string, unknown>, (f: string) => void][] = [
      ["obone", {}, (f) => expect(deserialize(readFileSync(f, "utf8")).name).toBe("Robot")],
      ["json", { animations: ["talk"] }, (f) => expect(JSON.parse(readFileSync(f, "utf8")).animations.map((a: { name: string }) => a.name)).toEqual(["talk"])],
      ["obonb", {}, (f) => expect(deserializeBinary(new Uint8Array(readFileSync(f))).animations.map((a) => a.name)).toEqual(["idle", "talk"])],
      ["png", { animation: "talk", time: 0.5 }, (f) => expect([...magic(f)]).toEqual([0x89, 0x50, 0x4e, 0x47])],
      ["png", { animation: "idle", sequence: true, fps: 10, scale: 0.25 }, (f) => expect(magic(f, 2).toString()).toBe("PK")],
      ["jpeg", { animation: "talk", time: 0.4, scale: 0.5 }, (f) => expect([...magic(f, 3)]).toEqual([0xff, 0xd8, 0xff])],
      ["apng", { animation: "idle", fps: 8, scale: 0.25 }, (f) => expect(readFileSync(f).includes(Buffer.from("acTL"))).toBe(true)],
      ["gif", { animation: "idle", fps: 8, scale: 0.25, transparent: true }, (f) => expect(magic(f, 3).toString()).toBe("GIF")],
      ["psd", { animation: "idle", fps: 4, scale: 0.25 }, (f) => expect(magic(f).toString()).toBe("8BPS")],
      // The talk animation plays a WAV voice: the videos carry it (an audio stream chunk / a sound track).
      ["avi", { animation: "talk", fps: 10, scale: 0.25 }, (f) => {
        expect(magic(f).toString()).toBe("RIFF");
        expect(readFileSync(f).includes(Buffer.from("01wb"))).toBe(true);
      }],
      ["mov", { animation: "talk", fps: 10, scale: 0.25 }, (f) => {
        expect(readFileSync(f).includes(Buffer.from("moov"))).toBe(true);
        expect(readFileSync(f).includes(Buffer.from("soun"))).toBe(true);
      }],
      ["avi", { animation: "talk", fps: 10, scale: 0.25, audio: false }, (f) => expect(readFileSync(f).includes(Buffer.from("01wb"))).toBe(false)],
      ...(findFfmpeg()
        ? ([
            ["mp4", { animation: "talk", fps: 10, scale: 0.25 }, (f: string) => {
              expect(magic(f, 8).subarray(4).toString()).toBe("ftyp");
              expect(readFileSync(f).includes(Buffer.from("mp4a"))).toBe(true); // AAC sound
            }],
            ["webm", { animation: "talk", fps: 10, scale: 0.25 }, (f: string) => {
              expect([...magic(f)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
              expect(readFileSync(f).includes(Buffer.from("A_OPUS"))).toBe(true);
            }],
          ] as [string, Record<string, unknown>, (f: string) => void][])
        : []),
      ["spritesheet", { engine: "godot", fps: 6, scale: 0.25 }, (f) => expect(magic(f, 2).toString()).toBe("PK")],
      ["web", { singleFile: true }, (f) => {
        const html = readFileSync(f, "utf8");
        expect(html).toContain("<openbone-player");
        expect(html.length).toBeGreaterThan(60000); // player + embedded animation and voice
      }],
      ["web", {}, (f) => expect(magic(f, 2).toString()).toBe("PK")],
    ];
    for (const [format, args, check] of cases) {
      const file = out(`out-${format}-${Object.keys(args).join("-") || "default"}.${format}`);
      const msg = await call("export_file", { format, out: file, ...args });
      expect(msg, format).toContain("Saved");
      expect(statSync(file).size, format).toBeGreaterThan(20);
      check(file);
    }
  }, 120000);

  it("traces a mesh from a painted region", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "knight.obone") });
    const r = JSON.parse(await call("trace_mesh", { slot: "torso", interior: 3 }));
    expect(r.outline).toBeGreaterThan(8);
    expect(r.triangles).toBeGreaterThan(r.outline - 2);
    const doc = deserialize(readFileSync(path.join(dir, "knight.obone"), "utf8"));
    const slot = doc.skeleton.slots.find((s) => s.name === "torso")!;
    expect(doc.skeleton.skins[0].attachments[slot.id]["knight-torso"].type).toBe("mesh");
  });

  it("lip-syncs a WAV voice onto a mouth slot", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "robot.obone") });
    const r = JSON.parse(await call("lip_sync", { sound: "robot-voice", slot: "mouth", animation: "idle", start: 0.5 }));
    expect(r.keys).toBeGreaterThan(8);
    expect(r.shapes).toContain("round→mouth-round");
    const doc = deserialize(readFileSync(path.join(dir, "robot.obone"), "utf8"));
    const idle = doc.animations.find((a) => a.name === "idle")!;
    expect(idle.audio?.[0].time).toBe(0.5);
    expect(idle.duration).toBeGreaterThan(4);
  });

  it("poses a chain toward a point, in setup or as keys", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "knight.obone") });
    const setup = JSON.parse(await call("pose_bones", { bone: "front-hand", x: 150, y: 200, chain: 3 }));
    expect(setup.bones.length).toBeGreaterThan(1);
    const keyed = JSON.parse(await call("pose_bones", { bone: "back-hand", x: 450, y: 200, chain: 3, animation: "idle", time: 1.2 }));
    expect(keyed.bones.length).toBeGreaterThan(1);
    const doc = deserialize(readFileSync(path.join(dir, "knight.obone"), "utf8"));
    const lf = doc.skeleton.bones.find((b) => b.name === "back-forearm")!;
    const tl = doc.animations.find((a) => a.name === "idle")!.timelines.find((t) => t.target === "bone" && t.id === lf.id && t.property === "rotation");
    expect((tl?.keys as { time: number }[]).some((k) => Math.abs(k.time - 1.2) < 1e-6)).toBe(true);
  });

  it("bakes IK into bone keys and keys the IK off", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "walker.obone") });
    const r = JSON.parse(await call("bake_constraints", { animation: "walk", fps: 30 }));
    expect(r.ok).toBe(true);
    expect(r.bones.length).toBeGreaterThan(0);
    expect(r.constraintsKeyedOff.length).toBe(2);
    const doc = deserialize(readFileSync(path.join(dir, "walker.obone"), "utf8"));
    const walk = doc.animations.find((a) => a.name === "walk")!;
    for (const ik of doc.skeleton.ik) {
      const mix = walk.timelines.find((t) => t.target === "ik" && t.id === ik.id && t.property === "mix");
      expect(mix?.keys.map((k) => k.value)).toEqual([0]);
      expect(walk.timelines.some((t) => t.target === "bone" && t.id === ik.bones[0] && t.property === "rotation")).toBe(true);
    }
    await expect(call("bake_constraints", { animation: "nope" })).rejects.toThrow(/not found/);
  });

  it("cleans up captured motion: smooth, lock feet, find and crop a loop", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "walker.obone") });
    const smooth = JSON.parse(await call("smooth_keys", { animation: "walk", strength: 1 }));
    expect(smooth.ok).toBe(true);
    const feet = JSON.parse(await call("lock_feet", { animation: "walk" }));
    expect(feet.ok).toBe(true);
    expect(Object.keys(feet.contacts).length).toBeGreaterThan(0);
    const loop = JSON.parse(await call("find_loop", { animation: "walk", minLength: 0.3, crop: true }));
    expect(loop.ok).toBe(true);
    expect(loop.end).toBeGreaterThan(loop.start);
    const doc = deserialize(readFileSync(path.join(dir, "walker.obone"), "utf8"));
    expect(doc.animations.find((a) => a.name === "walk")!.duration).toBeCloseTo(loop.length, 3);
    await call("add_marker", { animation: "walk", time: 0.1, name: "contact" });
    const after = deserialize(readFileSync(path.join(dir, "walker.obone"), "utf8"));
    expect(after.animations.find((a) => a.name === "walk")!.markers).toEqual([{ time: 0.1, name: "contact" }]);
    await expect(call("lock_feet", { animation: "walk", bones: ["nope"] })).rejects.toThrow(/not found/);
  });

  it("smooths and prunes weights, and reports stats", async () => {
    const dir = sandbox();
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "knight.obone") });
    expect(await call("smooth_weights", { slot: "drape", attachment: "drape", strength: 0.6 })).toBeTruthy();
    expect(await call("prune_weights", { slot: "drape", attachment: "drape", threshold: 0.2, maxInfluences: 1 })).toBeTruthy();
    const doc = deserialize(readFileSync(path.join(dir, "knight.obone"), "utf8"));
    const cape = doc.skeleton.slots.find((s) => s.name === "drape")!;
    const mesh = doc.skeleton.skins[0].attachments[cape.id].drape as { weights: { weight: number }[][] };
    expect(mesh.weights.every((w) => w.length === 1 && Math.abs(w[0].weight - 1) < 1e-6)).toBe(true);
    const stats = JSON.parse(await call("get_stats"));
    expect(stats.bones).toBe(doc.skeleton.bones.length);
    expect(stats.vertices).toBeGreaterThan(40);
    expect(stats.drawCallsEstimate).toBeGreaterThanOrEqual(1);
  });

  it("retargets another project's animation from its path, with its art paths made relative to this project", async () => {
    const dir = sandbox();
    // The source sits in another folder, with its art next to it.
    const other = path.join(dir, "other");
    cpSync(path.join(dir, "knight.obone"), path.join(other, "knight.obone"));
    cpSync(path.join(dir, "assets"), path.join(other, "assets"), { recursive: true });
    const { call } = await connect();
    await call("open_project", { path: path.join(dir, "walker.obone") });
    const r = JSON.parse(await call("retarget_animations", { document: "other/knight.obone", animations: ["attack"], onConflict: "rename" }));
    expect(r.ok).toBe(true);
    expect(r.animations[0]).toMatchObject({ from: "attack", name: "attack" });
    expect(r.mapping["front-arm"]).toBe("front-arm");
    expect(r.scale).toBeGreaterThan(0);
    const doc = deserialize(readFileSync(path.join(dir, "walker.obone"), "utf8"));
    const anim = doc.animations.find((a) => a.name === "attack")!;
    expect(anim.timelines.length).toBeGreaterThan(3);
    // import_data takes a path too; the Knight's skin brings its images, found from here.
    const im = JSON.parse(await call("import_data", { document: "other/knight.obone", skins: ["default"] }));
    expect(im.images.length).toBeGreaterThan(3);
    const after = deserialize(readFileSync(path.join(dir, "walker.obone"), "utf8"));
    for (const name of im.images) {
      const img = after.images.find((i) => i.name === name)!;
      expect(img.src.startsWith("other/assets/") || img.src.startsWith("data:")).toBe(true);
      if (!img.src.startsWith("data:")) expect(statSync(path.join(dir, img.src)).isFile()).toBe(true);
    }
  });
});
