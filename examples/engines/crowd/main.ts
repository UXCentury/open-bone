// Many copies of one character, played by the TypeScript runtime or by the WebAssembly engine and drawn by the same
// renderer. `?character=knight`, `?engine=ts` and `?count=300` choose the start settings.
import { parseDocument, textureAssets } from "@openbone/core";
import { WebGLRenderer } from "@openbone/render-webgl";
import { type Drawable, OpenBoneInstance } from "@openbone/runtime";
import { createQuickJsHost } from "@openbone/scripting";
import { loadOpenBone } from "@openbone/wasm";

interface Character {
  advance(dt: number): void;
  dispose(): void;
  target: Drawable;
}

/** The slots to keep of each example: the character without the scenery. */
const CHARACTERS: Record<string, RegExp> = {
  starcaller: /^(scarf|arm|body|hand|head|mouth|eyes|crystal-glow|crystal-dust)$/,
  knight: /^(?!bg-)/,
};

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const characterSelect = document.getElementById("character") as HTMLSelectElement;
const engineSelect = document.getElementById("engine") as HTMLSelectElement;
const countSelect = document.getElementById("count") as HTMLSelectElement;
const stats = document.getElementById("stats")!;
characterSelect.value = params.get("character") ?? characterSelect.value;
engineSelect.value = params.get("engine") ?? engineSelect.value;
countSelect.value = params.get("count") ?? countSelect.value;

const src = `/examples/${characterSelect.value}.obone`;
const doc = parseDocument(new Uint8Array(await (await fetch(src)).arrayBuffer()));
const hidden = new Set(doc.skeleton.slots.filter((s) => !CHARACTERS[characterSelect.value].test(s.name)).map((s) => s.id));
for (const s of doc.skeleton.slots) if (hidden.has(s.id)) s.attachment = null;
for (const a of doc.animations) a.timelines = a.timelines.filter((t) => !hidden.has(t.target));
// The knight's "scroll" script only moves the scenery.
const scroll = doc.scripts.find((s) => s.name === "scroll")?.id;
doc.scripts = doc.scripts.filter((s) => s.id !== scroll);
for (const m of doc.stateMachines) m.scripts = m.scripts?.filter((id) => id !== scroll);
const images = new Map<string, HTMLImageElement>();
await Promise.all(
  textureAssets(doc).map(async (t) => {
    const img = new Image();
    // Not img.decode(): it waits while the page is in the background.
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error(`Could not load ${t.src}`));
      img.src = new URL(t.src, new URL(src, location.href)).href;
    });
    images.set(t.id, img);
  }),
);
const [wasm, scriptHost] = await Promise.all([loadOpenBone(), createQuickJsHost()]);
const wasmDoc = wasm.load(doc);

canvas.width = 1600;
canvas.height = 900;
const renderer = new WebGLRenderer(canvas, (id) => images.get(id));

const walks = doc.stateMachines[0]?.inputs.some((i) => i.name === "walk");
function create(): Character {
  if (engineSelect.value === "wasm") {
    const i = wasmDoc.createInstance();
    i.useStateMachine();
    if (walks) i.setInput("walk", true);
    return { advance: (dt) => i.advance(dt), dispose: () => i.dispose(), target: i };
  }
  const i = new OpenBoneInstance(doc, { scriptHost });
  i.useStateMachine();
  if (walks) i.stateMachine?.setInput("walk", true);
  return { advance: (dt) => i.advance(dt), dispose: () => i.dispose(), target: i.skeleton };
}

// The size of one character, to fit the rows to the canvas.
const sample = wasmDoc.createInstance();
sample.useStateMachine();
sample.advance(0);
const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
for (const item of sample.drawList())
  for (let i = 0; i < item.vertices.length; i += 2) {
    box.minX = Math.min(box.minX, item.vertices[i]);
    box.maxX = Math.max(box.maxX, item.vertices[i]);
    box.minY = Math.min(box.minY, item.vertices[i + 1]);
    box.maxY = Math.max(box.maxY, item.vertices[i + 1]);
  }
sample.dispose();

let crowd: Character[] = [];
let pose = 0;
let draw = 0;
let frames = 0;
let since = performance.now();

function restart() {
  for (const c of crowd) c.dispose();
  crowd = Array.from({ length: Number(countSelect.value) }, create);
  // Start everyone at another moment, so they don't move in step.
  crowd.forEach((c, i) => {
    for (let f = 0; f < (i * 7) % 40; f++) c.advance(1 / 20);
  });
  pose = draw = frames = 0;
  since = performance.now();
  stats.textContent = "measuring…";
}
characterSelect.onchange = () => {
  location.search = `?character=${characterSelect.value}&engine=${engineSelect.value}&count=${countSelect.value}`;
};
engineSelect.onchange = countSelect.onchange = restart;
restart();

let last = performance.now();
requestAnimationFrame(function frame(now) {
  const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
  last = now;

  const t0 = performance.now();
  for (const c of crowd) c.advance(dt);
  const t1 = performance.now();
  const cols = Math.ceil(Math.sqrt(crowd.length * 1.6));
  const rows = Math.ceil(crowd.length / cols);
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  const dx = canvas.width / (cols + 0.5);
  const zoom = Math.min((dx * 1.3) / width, (canvas.height * 0.94) / (height * (1 + (rows - 1) * 0.55)));
  const dy = rows > 1 ? (canvas.height * 0.94 - height * zoom) / (rows - 1) : 0;
  crowd.forEach((c, i) => {
    const row = Math.floor(i / cols);
    const x = dx * ((i % cols) + (row % 2 ? 1 : 0.5)) - ((box.minX + box.maxX) / 2) * zoom;
    const y = canvas.height * 0.03 + box.maxY * zoom + row * dy;
    renderer.render(c.target, { x: x - doc.originX * zoom, y: y - doc.originY * zoom, zoom }, i ? null : [0, 0, 0, 0]);
  });
  const t2 = performance.now();

  pose += t1 - t0;
  draw += t2 - t1;
  frames++;
  if (now - since > 1000) {
    const ms = (v: number) => (v / frames).toFixed(1);
    stats.textContent = `animation ${ms(pose)} ms + drawing ${ms(draw)} ms per frame, ${Math.round((frames * 1000) / (now - since))} fps`;
    pose = draw = frames = 0;
    since = now;
  }
  requestAnimationFrame(frame);
});
