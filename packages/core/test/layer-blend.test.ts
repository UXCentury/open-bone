import { describe, expect, it } from "vitest";
import { DocumentStore, createDocument } from "../src/index.ts";

describe("layer blend", () => {
  it("adds additive layers and switches a layer between replace and add", () => {
    const s = new DocumentStore();
    s.load(createDocument("layers"));
    s.apply("createStateMachine", { name: "main", layerName: "body" });
    s.apply("addLayer", { stateMachine: "main", name: "breath", blend: "add" });
    const layers = () => s.doc.stateMachines[0].layers;
    expect(layers().map((l) => l.blend)).toEqual([undefined, "add"]);
    s.apply("updateLayer", { stateMachine: "main", layer: "body", blend: "add", name: "torso" });
    expect(layers()[0]).toMatchObject({ name: "torso", blend: "add" });
    s.apply("updateLayer", { stateMachine: "main", layer: "breath", blend: "replace" });
    expect("blend" in layers()[1]).toBe(false);
  });
});
