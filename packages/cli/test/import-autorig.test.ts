import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateSync } from "node:zlib";
import { DocumentStore, createDocument, deserialize, serialize, validate } from "@openbone/core";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const bin = path.join(root, "packages/cli/src/bin.ts");
const exec = promisify(execFile);

/** Run the CLI; resolves with its output and exit code instead of throwing on a non-zero exit. */
async function cli(...args: string[]): Promise<{ code: number; out: string }> {
  try {
    const { stdout, stderr } = await exec(process.execPath, ["--import", "tsx", bin, ...args], { cwd: root });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    const x = e as { code: number; stdout: string; stderr: string };
    return { code: x.code, out: x.stdout + x.stderr };
  }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Buffer) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A solid RGBA PNG. */
function png(w: number, h: number, rgba: [number, number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgba).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A small skeleton JSON (4.2 layout) with a two-region atlas next to it. */
function skeletonFiles(dir: string): string {
  writeFileSync(path.join(dir, "page.png"), png(64, 32, [200, 80, 40, 255]));
  writeFileSync(path.join(dir, "hero.atlas"), ["page.png", "size: 64,32", "filter: Linear,Linear", "body", "  bounds: 0,0,32,32", "arm", "  bounds: 32,0,32,16", ""].join("\n"));
  const json = {
    skeleton: { spine: "4.2.0", x: -20, y: 0, width: 60, height: 60 },
    bones: [{ name: "root" }, { name: "hip", parent: "root", y: 30 }, { name: "arm", parent: "hip", x: 10, y: 10, length: 30 }],
    slots: [
      { name: "body", bone: "hip", attachment: "body" },
      { name: "arm", bone: "arm", attachment: "arm" },
    ],
    skins: [{ name: "default", attachments: { body: { body: { width: 32, height: 32 } }, arm: { arm: { x: 16, width: 32, height: 16 } } } }],
    animations: { wave: { bones: { arm: { rotate: [{ value: 0 }, { time: 0.5, value: 45 }, { time: 1, value: 0 }] } } } },
  };
  const file = path.join(dir, "hero.json");
  writeFileSync(file, JSON.stringify(json));
  return file;
}

describe("openbone import", () => {
  it("writes an OpenBone file next to the JSON, and never replaces one unless --force", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ob-import-"));
    const file = skeletonFiles(dir);
    const out = path.join(dir, "hero.obone");

    const first = await cli("import", file);
    expect(first.code).toBe(0);
    expect(first.out).toMatch(/3 bones, 2 slots, 1 skin\(s\), 1 animation\(s\), 2 image\(s\)/);
    const doc = deserialize(readFileSync(out, "utf8"));
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
    expect(doc.animations.map((a) => a.name)).toEqual(["wave"]);
    expect(doc.images.map((i) => [i.name, i.width, i.height]).sort()).toEqual([
      ["arm", 32, 16],
      ["body", 32, 32],
    ]);
    expect(doc.images.every((i) => i.src.startsWith("data:image/png"))).toBe(true);

    const saved = readFileSync(out, "utf8");
    const again = await cli("import", file);
    expect(again.code).toBe(1);
    expect(again.out).toMatch(/already exists: pass --force/);
    expect(readFileSync(out, "utf8")).toBe(saved);
    expect((await cli("import", file, "--force")).code).toBe(0);

    const other = path.join(dir, "out", "copy.obone");
    expect((await cli("import", file, "--out", other)).code).toBe(0);
    expect(existsSync(other)).toBe(true);
  }, 60_000);

  it("fails clearly on JSON it does not read", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ob-import-"));
    const file = path.join(dir, "data.json");
    writeFileSync(file, JSON.stringify({ hello: "world" }));
    const r = await cli("import", file);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/not skeleton JSON/);
    expect(existsSync(path.join(dir, "data.obone"))).toBe(false);
  }, 60_000);
});

describe("openbone autorig", () => {
  /** A paper doll: one slot per body part, all on the root bone, placed where the parts overlap. */
  function doll(dir: string): string {
    const store = new DocumentStore(createDocument("Doll"));
    const rootBone = store.doc.skeleton.bones[0].id;
    const parts: [string, number, number, number, number][] = [
      ["head", 60, 60, 0, 265],
      ["torso", 70, 110, 0, 185],
      ["pelvis", 70, 40, 0, 120],
      ["upper arm L", 24, 70, -42, 195],
      ["forearm L", 22, 65, -42, 135],
      ["upper arm R", 24, 70, 42, 195],
      ["forearm R", 22, 65, 42, 135],
      ["thigh L", 28, 75, -18, 75],
      ["shin L", 26, 75, -18, 15],
      ["thigh R", 28, 75, 18, 75],
      ["shin R", 26, 75, 18, 15],
    ];
    for (const [name, w, h, x, y] of parts) {
      const src = `data:image/png;base64,${png(w, h, [120, 140, 200, 255]).toString("base64")}`;
      const image = store.apply("addImage", { name, src, width: w, height: h }) as { id: string };
      const slot = store.apply("addSlot", { name, bone: rootBone }) as { id: string };
      store.apply("addRegion", { slot: slot.id, name, image: image.id, x, y, width: w, height: h });
    }
    const file = path.join(dir, "doll.obone");
    writeFileSync(file, serialize(store.doc));
    return file;
  }

  it("--dry-run prints the plan and leaves the file alone", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ob-autorig-"));
    const file = doll(dir);
    const before = readFileSync(file, "utf8");
    const r = await cli("autorig", file, "--dry-run");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/bone upper_arm_l \(under torso\)/);
    expect(r.out).toMatch(/ik leg_ik_l/);
    expect(readFileSync(file, "utf8")).toBe(before);
  }, 60_000);

  it("rigs the parts and saves in place, or to --out", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ob-autorig-"));
    const file = doll(dir);
    const before = readFileSync(file, "utf8");
    const out = path.join(dir, "rigged.obone");
    const r = await cli("autorig", file, "--out", out);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/13 bone\(s\), 11 part\(s\), 2 leg IK/);
    expect(readFileSync(file, "utf8")).toBe(before);
    const doc = deserialize(readFileSync(out, "utf8"));
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
    const bone = (n: string) => doc.skeleton.bones.find((b) => b.name === n)!;
    const parentOf = (n: string) => doc.skeleton.bones.find((b) => b.id === bone(n).parent)?.name;
    expect(parentOf("forearm_l")).toBe("upper_arm_l");
    expect(parentOf("upper_arm_l")).toBe("torso");
    expect(parentOf("shin_r")).toBe("thigh_r");
    expect(doc.skeleton.slots.find((s) => s.name === "forearm L")!.bone).toBe(bone("forearm_l").id);

    const plain = await cli("autorig", file, "--no-ik", "--slots", "torso,pelvis,head");
    expect(plain.code).toBe(0);
    const inPlace = deserialize(readFileSync(file, "utf8"));
    expect(inPlace.skeleton.bones.map((b) => b.name).sort()).toEqual(["head", "pelvis", "root", "torso"]);
  }, 60_000);

  it("rejects an unknown --details value", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ob-autorig-"));
    const r = await cli("autorig", doll(dir), "--details", "some");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/--details must be one of: share, bones/);
  }, 60_000);
});
