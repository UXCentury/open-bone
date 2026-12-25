// A whole scene played by the C++ engine (@openbone/wasm): pointer, sound and all. `?example=windswept` picks another.
import { textureAssets } from "@openbone/core";
import { WebAudioBackend } from "@openbone/player/audio";
import { WebGLRenderer } from "@openbone/render-webgl";
import { loadDocumentFonts } from "@openbone/runtime";
import { loadOpenBone } from "@openbone/wasm";

const select = document.getElementById("scene") as HTMLSelectElement;
const canvas = document.getElementById("stage") as HTMLCanvasElement;
const log = document.getElementById("log")!;
select.value = new URLSearchParams(location.search).get("example") ?? "starcaller";
select.onchange = () => {
  location.search = `?example=${select.value}`;
};

const src = new URL(`/examples/${select.value}.obone`, location.href).href;
const engine = await loadOpenBone();
const file = engine.load(await (await fetch(src)).arrayBuffer());
const { doc } = file;
const images = new Map<string, HTMLImageElement>();
await Promise.all([
  ...textureAssets(doc).map(async (t) => {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error(`Could not load ${t.src}`));
      img.src = new URL(t.src, src).href;
    });
    images.set(t.id, img);
  }),
  loadDocumentFonts(doc, (f) => new URL(f.src, src).href),
]);

const scene = file.createInstance();
const audio = new WebAudioBackend(doc, {
  resolveUrl: (a) => new URL(a.src, src).href,
  onLog: (m) => (m.startsWith("could not") ? console.error(m) : console.debug(m)),
});
audio.unlock(window);
void audio.preload();
scene.on("audio", audio.handle);
scene.on("log", (l) => (l.error ? console.error : console.log)(l.message));
const states: Record<string, string> = {};
scene.on("stateChange", (s) => {
  states[s.layer] = s.to;
  log.textContent = `C++ engine ${engine.version}, state: ${Object.values(states).join(", ")}`;
});
if (doc.stateMachines.length) scene.useStateMachine();
else scene.play(doc.animations[0].name);

const ratio = Math.min(2, devicePixelRatio);
canvas.width = doc.width * ratio;
canvas.height = doc.height * ratio;
canvas.style.aspectRatio = `${doc.width} / ${doc.height}`;
canvas.style.background = doc.background ?? "";
const renderer = new WebGLRenderer(canvas, (id) => images.get(id));

for (const [event, type] of [["pointerdown", "down"], ["pointermove", "move"], ["pointerup", "up"]] as const)
  canvas.addEventListener(event, (e) => {
    const box = canvas.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * doc.width;
    const y = ((e.clientY - box.top) / box.height) * doc.height;
    scene.pointer(type, ...scene.artboardToSkeleton(x, y));
  });

let last = performance.now();
requestAnimationFrame(function frame(now) {
  scene.advance(Math.min(0.1, Math.max(0, now - last) / 1000));
  last = now;
  renderer.render(scene, { x: 0, y: 0, zoom: ratio });
  requestAnimationFrame(frame);
});
