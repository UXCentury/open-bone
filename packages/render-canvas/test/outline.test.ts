import { readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { DocumentStore, deserialize } from "@openbone/core";
import { OpenBoneInstance } from "@openbone/runtime";
import { describe, expect, it } from "vitest";
import { CanvasRenderer, type Ctx2D } from "../src/index.ts";

const examples = new URL("../../../examples/", import.meta.url);

describe("outlines", () => {
  it("follow each picture's shape when a glow and a line share the scratch layer", async () => {
    const s = new DocumentStore(deserialize(readFileSync(new URL("knight.obone", examples), "utf8")));
    const at = s.doc.skeleton.slots.findIndex((x) => x.name === "front-upper");
    s.apply("addSlot", { name: "line", bone: "root", index: at });
    s.apply("addOutline", { slot: "line", color: "#ffffff", width: 5, glow: 10, glowColor: "#38c8ff", end: "shield" });
    const images = new Map<string, unknown>();
    for (const i of s.doc.images) images.set(i.id, await loadImage(readFileSync(new URL(i.src, examples))));
    const inst = new OpenBoneInstance(s.doc, {});
    inst.play("walk");
    for (let i = 0; i < 30; i++) inst.advance(1 / 60);
    const canvas = createCanvas(s.doc.width, s.doc.height);
    const ctx = canvas.getContext("2d");
    const r = new CanvasRenderer(ctx as unknown as Ctx2D, (id) => images.get(id) as never);
    r.render(inst.skeleton, { clear: false, background: null, view: { x: 0, y: 0, zoom: 1 } } as never);
    // Around the fist: a line, not a filled square.
    const px = ctx.getImageData(455, 390, 65, 65).data;
    let white = 0;
    for (let i = 0; i < px.length; i += 4) if (Math.min(px[i], px[i + 1], px[i + 2]) > 250) white++;
    expect(white).toBeGreaterThan(100);
    expect(white).toBeLessThan(500);
  });
});
