# @openbone/wasm

The OpenBone C++ engine as WebAssembly: faster playback for scenes with many skeletons.

[![npm](https://img.shields.io/npm/v/@openbone/wasm)](https://www.npmjs.com/package/@openbone/wasm)
[![MIT licence](https://img.shields.io/badge/licence-MIT-blue)](https://github.com/UXCentury/open-bone/blob/main/LICENSE)

[OpenBone](https://github.com/UXCentury/open-bone) is open-source 2D skeletal animation: bone rigging,
interactive state machines and an MCP server for AI agents. This package plays its documents with
[OpenBone Lib](https://github.com/UXCentury/open-bone/tree/main/runtimes/cpp), the C++ runtime, compiled to WebAssembly.
It gives the same draw lists, events and states as [`@openbone/runtime`](https://www.npmjs.com/package/@openbone/runtime),
and [`@openbone/render-webgl`](https://www.npmjs.com/package/@openbone/render-webgl) draws it.

## When to use it

`@openbone/runtime` stays the default: it is smaller, starts at once and is easier to debug. Use this package when posing
many skeletons takes too much of your frame, above all with meshes and physics.

Milliseconds per frame to advance 100 characters and build their draw lists (Chrome on a desktop, one machine; measure
your own scene):

| Example | TypeScript | WebAssembly |
|---|---|---|
| `tail` (mesh, physics) | 2.6 | 1.1 |
| `starcaller` (meshes, cloth, a script) | 9.6 | 3.9 |
| `windswept` (meshes, physics) | 12.1 | 6.4 |
| `walker` (simple rig, two scripts) | 9.4 | 7.6 |
| `knight` (simple rig, a script) | 6.9 | 6.2 |

Scripts cost about the same in both, because both run them in QuickJS. When they take most of the time, as in the last two
rows, switching engines gains little.

| Build | Download (gzip) |
|---|---|
| `loadOpenBone()` | 0.7 MB |
| `loadOpenBone({ scripts: false })`: document scripts don't run | 0.4 MB |

## Install

```bash
npm install @openbone/wasm @openbone/render-webgl @openbone/runtime @openbone/core
```

## Quick start

```ts
import { textureAssets } from "@openbone/core";
import { WebGLRenderer } from "@openbone/render-webgl";
import { loadOpenBone } from "@openbone/wasm";

const engine = await loadOpenBone(); // once per page
const url = "/knight.obone";
const file = engine.load(await (await fetch(url)).arrayBuffer());

const images = new Map<string, HTMLImageElement>();
await Promise.all(
  textureAssets(file.doc).map(async (t) => {
    const img = new Image();
    img.src = new URL(t.src, new URL(url, location.href)).href;
    await img.decode();
    images.set(t.id, img);
  }),
);

const knight = file.createInstance(); // as many as you like
knight.useStateMachine("knight");
knight.setInput("walk", true);
knight.on("event", (e) => console.log(e.name));

const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
const renderer = new WebGLRenderer(canvas, (id) => images.get(id));
const zoom = canvas.width / file.doc.width;

let last = performance.now();
requestAnimationFrame(function frame(now) {
  knight.advance(Math.min(0.1, (now - last) / 1000));
  last = now;
  renderer.render(knight, { x: 0, y: 0, zoom });
  requestAnimationFrame(frame);
});
```

## Good to know

- **Free what you create.** The garbage collector doesn't see WebAssembly memory: call `dispose()` on instances and
  documents you no longer need.
- **`drawList()` arrays are views** of the engine's memory. Use them before the next call into the engine, or copy them.
- **Listeners run after the call** that caused them (`advance`, `fire`…), so they may call the engine themselves.
- **Events**: `event`, `stateChange`, `audio` (sound commands for your audio code) and `log` (script output and errors).
- **`saveState()` / `restoreState()`** use the same JSON as every OpenBone runtime.
- **Finding the .wasm file**: bundlers that understand `new URL("…", import.meta.url)` (Vite, webpack 5) copy it for you.
  Otherwise pass `wasmUrl` or `wasmBinary` to `loadOpenBone`. With Vite's dev server, add
  `optimizeDeps: { exclude: ["@openbone/wasm"] }`.
- **Content security policy**: WebAssembly needs `script-src 'wasm-unsafe-eval'`.
- **Not yet**: `@openbone/player` and the Pixi, Phaser, Three.js and CanvasKit packages use the TypeScript runtime.
  Bounding-box queries and nested-instance control are not in this API.

## Building it

The `.wasm` files are built, not committed. With [Emscripten](https://emscripten.org) on the `PATH`, or with Docker:

```bash
pnpm --filter @openbone/wasm build:native
```

The tests compare every example and conformance document with the TypeScript runtime; without the built files they are
skipped. Demos: `pnpm --filter @openbone/examples engines`, then
http://localhost:5190/wasm/ (whole scenes with sound) and http://localhost:5190/crowd/.

## Licence

MIT. The `.wasm` files contain OpenBone Lib, [nlohmann/json](https://github.com/nlohmann/json) (MIT),
[QuickJS-ng](https://github.com/quickjs-ng/quickjs) (MIT, not in the build without scripts), a port of earcut (ISC) and
Emscripten's system libraries (MIT, Apache-2.0 with LLVM exception).
