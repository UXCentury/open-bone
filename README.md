<p align="center"><img src="brand/logo.svg" alt="OpenBone logo" width="112" height="112" /></p>

<h1 align="center">OpenBone</h1>

<p align="center">
  <b>Open-source 2D skeletal animation. Rig characters with bones and weighted meshes, make them interactive with state machines, play them in every engine, and let an AI agent animate them for you.</b>
</p>

<p align="center">
  <a href="https://openbone.io/"><b>Website and docs</b></a> ·
  <a href="https://openbone.io/examples/">Live examples</a> ·
  <a href="https://openbone.io/getting-started/quick-start/">Quick start</a> ·
  <a href="https://github.com/UXCentury/open-bone/releases/latest">Download</a>
</p>

<p align="center">
  <a href="https://github.com/UXCentury/open-bone/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/UXCentury/open-bone?label=release&color=f08a4b" /></a>
  <a href="https://www.npmjs.com/package/@openbone/player"><img alt="npm" src="https://img.shields.io/npm/v/@openbone/player?label=npm&logo=npm" /></a>
  <a href="https://pub.dev/packages/openbone"><img alt="pub.dev" src="https://img.shields.io/pub/v/openbone?label=pub.dev&logo=flutter" /></a>
  <a href="https://www.nuget.org/packages/OpenBone.Runtime"><img alt="NuGet" src="https://img.shields.io/nuget/v/OpenBone.Runtime?label=NuGet&logo=nuget" /></a>
  <a href="https://central.sonatype.com/artifact/io.openbone/openbone-runtime"><img alt="Maven Central" src="https://img.shields.io/maven-metadata/v?metadataUrl=https%3A%2F%2Frepo1.maven.org%2Fmaven2%2Fio%2Fopenbone%2Fopenbone-runtime%2Fmaven-metadata.xml&label=Maven%20Central&logo=apachemaven" /></a>
  <a href="https://github.com/UXCentury/open-bone/tree/upm"><img alt="Unity package" src="https://img.shields.io/badge/Unity-upm-222?logo=unity" /></a>
  <a href="https://github.com/UXCentury/open-bone/tree/godot-addon"><img alt="Godot addon" src="https://img.shields.io/badge/Godot-4.4%2B-478cbf?logo=godotengine&logoColor=white" /></a>
  <a href="#let-an-agent-animate-mcp"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-8a63d2" /></a>
  <a href="https://openbone.io/"><img alt="Docs" src="https://img.shields.io/badge/docs-website-70c4fc" /></a>
</p>

<p align="center">
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/web.yml"><img alt="Web" src="https://github.com/UXCentury/open-bone/actions/workflows/web.yml/badge.svg" /></a>
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/runtime-cpp.yml"><img alt="C++ runtime" src="https://github.com/UXCentury/open-bone/actions/workflows/runtime-cpp.yml/badge.svg" /></a>
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/runtime-csharp.yml"><img alt="C# runtime" src="https://github.com/UXCentury/open-bone/actions/workflows/runtime-csharp.yml/badge.svg" /></a>
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/runtime-java.yml"><img alt="Java runtime" src="https://github.com/UXCentury/open-bone/actions/workflows/runtime-java.yml/badge.svg" /></a>
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/runtime-swift.yml"><img alt="Swift runtime" src="https://github.com/UXCentury/open-bone/actions/workflows/runtime-swift.yml/badge.svg" /></a>
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/runtime-flutter.yml"><img alt="Flutter runtime" src="https://github.com/UXCentury/open-bone/actions/workflows/runtime-flutter.yml/badge.svg" /></a>
  <a href="https://github.com/UXCentury/open-bone/actions/workflows/runtime-haxe.yml"><img alt="Haxe runtime" src="https://github.com/UXCentury/open-bone/actions/workflows/runtime-haxe.yml/badge.svg" /></a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-blue" /></a>
  <a href="https://github.com/UXCentury/open-bone/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/UXCentury/open-bone/total?label=downloads" /></a>
  <a href="https://github.com/UXCentury/open-bone/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/UXCentury/open-bone?style=flat" /></a>
  <a href="https://github.com/UXCentury/open-bone/commits/main"><img alt="Last commit" src="https://img.shields.io/github/last-commit/UXCentury/open-bone" /></a>
  <a href="https://github.com/UXCentury/open-bone/issues"><img alt="Open issues" src="https://img.shields.io/github/issues/UXCentury/open-bone" /></a>
  <a href="https://github.com/UXCentury/open-bone/pulls"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen" /></a>
</p>

<p align="center">
  <img src="docs/shapeshifter.webp" alt="Shapeshifter, an OpenBone example: an egg above a stone altar morphs into a dragon, a phoenix, a whale, a wolf and a sword, each change wrapped in lightning, fire, water, ice, crystal or leaves, with floating castles behind" width="640" />
  <br />
  <sub><i>Shapeshifter</i>: six painted forms on one shared mesh, morphing through ordinary state transitions. One <code>.obone</code> file with music and sound, and it plays the same in every engine. <a href="https://openbone.io/examples/#shapeshifter">Play it live</a>.</sub>
</p>

<p align="center">
  <img src="docs/outlines.webp" alt="Three OpenBone characters with outlines: Walker walking with a black cartoon line, the Knight attacking while his outline flashes red, and the star-keeper with a glow that changes from blue to violet to green" width="640" />
  <br />
  <sub><i>Outlines and glows</i>: one line around the whole character, never around each part. Key its colour to flash or pulse. <a href="https://openbone.io/guides/first-rig/#outlines-and-glows">How it works</a>.</sub>
</p>

![The OpenBone editor in Animate mode on Windswept: the girl mid-sentence with her mouth open, the Japanese subtitle, the skeleton tree, physics constraints in the Inspector, and the dopesheet with the voice line's waveform and the lip-sync mouth keys](docs/editor.webp)

- **Rigging**: bones, weighted meshes with free-form deformation, IK, transform, path and physics constraints, skins, clipping, outlines and glows, two-colour tint, texture atlases.
- **Interactive**: state machines with inputs, pointer listeners, live text, input bindings and sandboxed scripts.
- **Text that looks the same everywhere**: fonts travel inside the project, so every runtime draws your text in your typeface, Japanese included.
- **Animate faster**: key a skeleton from a video of a person or a webcam clip (tracked on your computer), then tidy it with smoothing, foot locking and loop finding; markers, motion paths, onion skin and a graph editor.
- **Sound built in**: sounds on the timeline, events and states, a mixer with buses and mute buttons, lip sync from a voice recording, and video exports with the sound mixed in.
- **Play it anywhere**: web (WebGL, Canvas, PixiJS, Phaser, Three.js, CanvasKit) and native runtimes for C/C++ (Godot, SDL3, SDL2, SFML, OpenGL, Cocos2d-x; an untested Unreal plugin), C# (Unity, MonoGame), Java (libGDX, Android), Swift, Flutter and Haxe, all checked against one conformance suite. Playback state saves to plain JSON and restores in any of them (save games, rollback netcode), and root motion moves the object in Unity and Godot.
- **Let an agent do it**: every edit is an MCP tool, and the editor shows an agent's work live.
- **Export everything**: JSON, binary, atlases, PNG and JPEG frames, GIF, APNG, PSD, sprite sheets, AVI, MOV, MP4 and WebM with sound, and a self-contained web page.

Everything in this repository is **MIT** and built only on permissively licensed open-source dependencies.

## Releases

Download the desktop app for Windows, macOS or Linux from the [**latest release**](https://github.com/UXCentury/open-bone/releases/latest)
([all releases](https://github.com/UXCentury/open-bone/releases)). What changed in each version is in
[CHANGELOG.md](CHANGELOG.md); the runtimes and packages for each engine are listed under [Install](#install).
Security fixes, the latest audit and how to report a vulnerability: [SECURITY.md](SECURITY.md).

## A word from UXCentury

We built OpenBone because 2D animation tools shouldn't lock artists and developers into one vendor's editor, file
format or runtime licence. Rigging, interactivity and playback in every major engine belong in the open, so OpenBone
is MIT from the editor down to the last runtime, and it stays that way.

It is also built for how people work now: every edit is a tool an AI agent can use, and you watch it happen live in the
editor. Try it, break it, and tell us what you make: [issues](https://github.com/UXCentury/open-bone/issues) and pull
requests are welcome.

— The [UXCentury](https://uxcentury.com) team

## Quick start

```bash
pnpm install
```

```bash
pnpm dev
```

The editor opens at http://localhost:5180 with the *Walker* example. **Menu → Examples…** opens the others; press **Play** to run one, or **Download** to save it as a single `.obone` file with its art and sound inside.

| Example | What it shows |
|---|---|
| **Shapeshifter** | An egg, dragon, phoenix, whale, wolf and sword that morph into each other on one shared mesh, with swirling elements, an animated background, music and sound (click it for the next form, or pick one with the buttons) |
| **Windswept** | A girl on a windy cliff: physics hair and skirt, a wind-blown tree and grass, drifting fog, clouds, petals and gulls, two Japanese lines lip-synced with subtitles, music and ambience, and buttons: Talk, Gulls and Gust, plus mute buttons for the music and the sound effects |
| **Starcaller** | A star-keeper above a sleeping village: her staff and gaze follow the pointer through IK and a script, and a click casts a shooting star along a path, with a spoken wish, sparkles, rising sky lanterns, a physics scarf under an aurora and a title in an embedded font |
| **Walker** | IK legs, a scarf mesh, an idle/walk blend eased by a script, a jump, a forest scrolling in parallax (click the path to walk, click him to jump) |
| **Knight** | Walk along a scrolling castle road, attack with swing and clang, salute with a spoken greeting |
| **Pip the fox**, **Robot** | Lip sync to a real voice and to a robot voice |
| **Tail** | A painted tail mesh bending along a path, spring antennae, a camera pan on a second state-machine layer |
| **Rocket** | Click to launch: particles, ignition and engine sounds, a landing back on the pad |
| **Pearl of the Deep** | A slot game in [`examples/slot`](examples/slot): sprite-sequence reels driven by one script, five paylines, a multiplier reel with nudges, a meshed sea-serpent mascot, coin particles, music and sound effects (demo credits only) |
| **Crash game** | A staged flow (idle → fly-out → flying → crash or cash-out), a live multiplier text, input bindings driving the parallax |
| **Button** | A state machine with a clipping mask, hover and click sounds |
| **Campfire** | Sprite-sequence flames, flickering firelight, a bending flame mesh, a crackle loop |

<p align="center">
  <img src="docs/windswept.webp" alt="Windswept, an OpenBone example: a girl with long silver hair on a windy clifftop says a Japanese line with lip sync and subtitles, while her hair, skirt, the tree, the grass and the clouds move in the wind" width="640" />
  <br />
  <sub><i>Windswept</i>: one <code>.obone</code> file with physics-driven hair, mesh grass and tree, drifting fog and petals, a lip-synced Japanese voice, music and buttons. An AI agent built it with the OpenBone MCP server.</sub>
</p>

The characters, backgrounds, sounds and voices were made with ElevenLabs ([licence](examples/assets/eleven/LICENSE.md), [Shapeshifter](examples/assets/shapeshifter/LICENSE.md)); the button and the explosion frames with Canva ([licence](examples/assets/canva/LICENSE.md)). The player demo is at http://localhost:5180/player.html. To host the examples elsewhere (a GitHub Release, a CDN), build with `VITE_OPENBONE_EXAMPLES_URL=https://…/`.

```bash
pnpm test
```

## Runtimes

| Platform | Package | Engines | Notes |
|---|---|---|---|
| TypeScript | `@openbone/runtime` | any | The reference runtime: posing, constraints, mixing, state machines, listeners, particles, text, audio commands, bounding-box queries |
| Web player | `@openbone/player` | browser | `<openbone-player>` element and `Player` class, WebGL2 or Canvas2D, Web Audio |
| Web renderers | `@openbone/render-webgl`, `@openbone/render-canvas` | browser, Node | Batched WebGL2 with stencil clipping; Canvas2D for the editor and headless PNG/GIF |
| WebAssembly | [`@openbone/wasm`](packages/wasm) | browser, Node | The C++ runtime for scenes with many skeletons; same results, drawn by `@openbone/render-webgl` |
| Web engines | [`@openbone/pixi`](packages/pixi), [`phaser`](packages/phaser), [`three`](packages/three), [`canvaskit`](packages/canvaskit) | PixiJS v8, Phaser 3.60+ and 4, Three.js r160+, CanvasKit 0.39–0.42 | Same batches as the WebGL renderer, checked frame for frame; engine pointer events |
| C / C++ | [`runtimes/cpp`](runtimes/cpp) | Godot 4, SDL3, SDL2, SFML 3, GLFW/OpenGL, Cocos2d-x 4 (legacy), any; Unreal 5 plugin (source only, untested) | C++17 port with a stable C API (`openbone.h`); scripts in embedded QuickJS; plays sound in Godot, Cocos2d-x, SDL3, SDL2 and SFML. Cocos2d-x 4.0 is no longer maintained; Axmol (MIT fork) has a near-identical API |
| C# / Unity / MonoGame | [`runtimes/csharp`](runtimes/csharp) | .NET Standard 2.1, Unity 2022.3+, MonoGame 3.8 | `OpenBone.Runtime` (scripts in Jint), the `com.openbone.runtime` package: importer, components, mesh, AudioSource bridge (tested in Unity 6), and `OpenBone.MonoGame`: renderer, player, SoundEffect bridge, DesktopGL sample |
| Java / Android | [`runtimes/java`](runtimes/java) | any JVM (Java 11+), libGDX 1.14, Android 7+ | Pure Java port; libGDX renderer and sound; Kotlin `OpenBoneView` with sound (SoundPool, MediaPlayer) and a Jetpack Compose `OpenBone` composable |
| Swift | [`runtimes/swift`](runtimes/swift) | iOS 15+, macOS 12+ | Swift API over the C API; Metal `OpenBoneView` (UIKit, AppKit) and SwiftUI `OpenBonePlayer`, with sound (AVFoundation) |
| Flutter | [`runtimes/flutter/openbone`](runtimes/flutter/openbone) | Flutter 3.41+ (Android, iOS, macOS, Linux, Windows) | `dart:ffi` plugin over the C API; `OpenBoneWidget` with sound (flutter_soloud); Swift Package Manager and CocoaPods |
| Haxe | [`runtimes/haxe`](runtimes/haxe) | Haxe 4.3+ (JS, eval, Python checked; any target) | Pure Haxe port with no dependencies; state machine scripts on the JS target |

Every native runtime implements [docs/runtime-spec.md](docs/runtime-spec.md) and passes the [conformance suite](conformance): the same poses, draw lists, events, audio commands and state-machine steps as the TypeScript runtime, for every example. CI runs each one on Linux, macOS and Windows where it applies. Demos of the knight in each web engine: `pnpm --filter @openbone/examples engines`, then http://localhost:5190.

### Install

Packages are published from each release (from 0.2.1 on; see [docs/releasing.md](docs/releasing.md#packages)).

| Platform | Install |
|---|---|
| Web / Node | `npm install @openbone/player` (or `runtime`, `pixi`, `phaser`, `three`, `canvaskit`, …); CLI: `npx openbone --help`; MCP server: `npx -y @openbone/mcp` |
| .NET / MonoGame | `dotnet add package OpenBone.Runtime` (+ `OpenBone.Scripting.Jint` for scripts, `OpenBone.MonoGame`) |
| Unity 2022.3+ | Package Manager → Add package from git URL: `https://github.com/UXCentury/open-bone.git#upm`, or `openupm add com.openbone.runtime` |
| Java / Android | `implementation("io.openbone:openbone-runtime:0.6.1")` (+ `openbone-scripting`, `openbone-gdx`, `openbone-android`) from Maven Central |
| Swift | Xcode → Add Package Dependencies → `https://github.com/UXCentury/open-bone`, product `OpenBone` |
| Flutter | `flutter pub add openbone` |
| Godot 4.4+ | Asset Store (Godot 4.7+) or AssetLib tab (4.4–4.6) → *OpenBone*, or unzip `openbone-godot-<version>.zip` from the [releases](https://github.com/UXCentury/open-bone/releases) into your project |
| C / C++ | `add_subdirectory(runtimes/cpp)` from a checkout (QuickJS and nlohmann/json are vendored) |

## Tools

### Let an agent animate (MCP)

This repo ships `.mcp.json`, so Claude Code picks up the `openbone` server automatically. For other clients:

```json
{ "mcpServers": { "openbone": { "command": "npx", "args": ["-y", "@openbone/mcp"] } } }
```

From a checkout instead of npm: `"command": "pnpm", "args": ["exec", "tsx", "/path/to/OpenBone/packages/mcp/src/bin.ts"]`.

Then ask: *"Create a project at ~/anim/robot.obone: a robot with IK arms, an idle and a wave animation, and a state machine that waves when clicked."* Click **Connect MCP** in the editor to watch it happen live. See [docs/mcp.md](docs/mcp.md).

### CLI

```bash
pnpm cli render examples/walker.obone --animation walk --time 0.25 --out walk.png
```

```bash
pnpm cli export 'examples/*.obone' --format atlas --out build/atlas --strip-whitespace --polygons --premultiplied
```

Formats: `obone`, `json`, `obonb`, `atlas`, `png`, `jpeg`, `gif`, `apng`, `psd`, `avi`, `mov`, `mp4`, `webm`, `spritesheet`, `web`. Quote globs; the CLI expands them. `pnpm cli` lists every command (validate, summary, render, gif, simulate, export, apply, ops, mcp).

### Desktop app

Installers for **Windows** (`.msi`, `.exe`), **macOS** (`.dmg`, Apple Silicon and Intel) and **Linux** (`.deb`, `.rpm`,
`.AppImage`) are attached to each [GitHub Release](https://github.com/UXCentury/open-bone/releases). To run or build it
from source:

```bash
pnpm desktop
```

```bash
pnpm desktop:build
```

Needs Rust and the Tauri system dependencies (on Linux: webkit2gtk-4.1, GTK 3). [docs/releasing.md](docs/releasing.md)
covers the installers, releases and code signing.

### Embed in a website

```html
<script type="module">
  import { definePlayerElement } from "@openbone/player";
  definePlayerElement();
</script>
<openbone-player src="walker.obone" state-machine="character"></openbone-player>
<script>
  const p = document.querySelector("openbone-player");
  p.setInput("speed", 1);
  p.addEventListener("openbone-event", (e) => console.log(e.detail.name));
</script>
```

## Features

<details>
<summary><b>Rigging</b>: bones, slots, skins, constraints</summary>

- **Bones** with parent/child hierarchy, length, rotation, translation, scale and shear, and inherit modes (normal, only translation, no rotation, no scale) that can be keyed per frame.
- **Slots** with draw order, colour/alpha tint, **two-colour tint** (a keyable dark colour for the image's shadows) and blend modes (normal, additive, multiply, screen).
- **Skins**: create, duplicate, rename and delete outfits and switch them live; attachments can override the default skin per outfit. **Skin bones and skin constraints** exist only in the skins that list them. **Skin sets** show several skins together (a hat skin with a coat skin) and are set by name like a skin.
- **Nested skeletons**: a whole skeleton from another project in a slot (a character holding an animated prop), playing its own animation on its own clock.
- **Constraints**, applied in a default or custom order:
  - **IK**: 1- and 2-bone, mix, bend direction, softness, stretch, compress and uniform scaling.
  - **Transform**: rotate/translate/scale/shear mixes, world or local space, absolute or relative.
  - **Path**: place and rotate a bone chain along a bezier path, with position, spacing and rotate modes, and constant speed (bones evenly spaced along uneven curves).
  - **Physics**: secondary motion (hair, cloth, tails) with inertia, strength, damping, gravity and wind; deterministic. Gravity, wind and IK softness follow the rig's **reference scale**.
  - **Sliders**: a bone's property or a number input scrubs an animation (corrective shapes, shadows, dials).

</details>

<details>
<summary><b>Attachments</b>: images, meshes, clipping, sequences, particles, text, atlases</summary>

- **Regions** (images), **vector shapes** (rect, rounded rect, ellipse, polygon with fill and stroke), **points** and **bounding boxes** (hit areas, optionally weighted to bones, or **circles**, cheaper to test). Game code can ask which boxes contain a point, cross a segment or overlap a rectangle or another skeleton, in every runtime.
- **Meshes**: deformable, weighted to bones, with deform keys (**free-form deformation**: drag vertices in Animate mode). **Linked meshes** reuse a mesh's geometry and weights with another image and can follow its deform keys. **Trace mesh** builds a mesh from an image's visible pixels, and re-tracing a weighted mesh binds it to the same bones again. **Mesh shapes** remesh as a grid, an ellipse or a strip, keeping the weights. **Vertex colours** tint each vertex, one colour or a gradient.
- **Clipping masks**: slots after the mask, up to an end slot, are drawn only inside its outline, or with **Inverse** only outside it (holes, cut-outs, reveal wipes).
- **Outlines and glows**: a cartoon line, a soft glow or both around a whole character or any group of parts. It follows the outer edge of the group as one shape, with no lines where the parts overlap, in every pose. Key its colour to flash, pulse or fade it.
- **Bezier paths** for path constraints, drawn and edited with the **Pen tool** (smooth, mirrored or broken handles), optionally bound to bones.
- **Sprite sequences** from numbered images, sprite sheets (grid, TexturePacker or Aseprite JSON) or a ZIP of frames: own fps, loop / once / ping-pong / hold-last, driven by time, keys or a number input.
- **Particle emitters** on any slot: rate and bursts, shapes, world or local space, lifetime, speed, gravity, drag, size, rotation and colour over life, dots, squares, sparks or **any image** as the particle. Presets (fire, smoke, sparks, confetti, exhaust, coins) plus **your own presets**, saved once and usable in every project. Seeded, so previews and exports match.
- **Text attachments** (font, size, weight, colour, alignment, outline) whose content can be a live template bound to inputs.
- **Embedded fonts**: TTF/OTF files (WOFF2 for the web) carried by the project like images and sounds; the family, weight and style are read from the file. Every runtime draws text with them before any installed font, so it looks the same in the editor, the web player, exports and each engine.
- **Texture atlas packing**: rotation, scaling (several scales in one pack), whitespace stripping, polygon outlines, alias (identical images stored once), blank-image skipping, edge padding and bleed, page size rules, PNG or JPEG pages, premultiplied alpha, and filter, wrap and pixel format for the runtimes.

</details>

<details>
<summary><b>Animation</b>: timelines, curves, dopesheet, graph</summary>

- Per-property timelines: bone transforms, slot colour and attachment (with an optional **fade** between attachments), the **skin** (costume changes), constraint values, mesh and path deform, sequence frame, particles, draw order (for the whole skeleton or just the parts of one folder).
- **Key editing**: multi-select (Shift/Ctrl-click, box, Ctrl/⌘+A), drag and nudge, **copy and paste** across animations, **scale** in time, change curves or delete together.
- Linear, stepped and bezier curves; a **Graph view** for value curves and bezier handles.
- **Dopesheet** grouped by bone, slot and constraint, with **Rec**, auto-key, hold bars, events (int/float/string payloads) and an audio lane with waveforms.
- **Free-form deformation**: with the Mesh tool in Animate mode, dragging vertices keys a deform at the playhead (weighted meshes and soft selection included).
- Per-animation export switch and colour; track mixing and cross-fades with an optional curve (values only the outgoing animation keys ease back to the setup pose, and a fade interrupted by another doesn't pop); **additive tracks** (breathing over a walk); **onion skin**, also from another animation.
- **Dopesheet helpers**: pin rows to the top, mute timelines in the preview, **Keyed only** in the Skeleton list, and new keys that take the curve picked last.
- **Mirror** a pose or a whole animation between bones named by side (armL ↔ armR), swapping or copying, for front or side views.
- **Markers**: named, coloured points in time on the timeline (*contact*, *passing*), with a line through the keys; drag to move, double-click to rename. Runtimes ignore them.
- **Keys menu tools**: **close the loop** (key the first pose again at the end), **offset chain** (each bone in a tail, cape or hair chain a few frames after its parent, wrapping around for loops), **crop** to a range, and **clean up motion** for captured takes (smooth jitter, lock sliding feet, crop to the best loop).
- **Motion paths**: where the selected bones travel over the animation, a dot per frame and bigger dots on keys.
- **Bake constraints into keys**: IK, transform, path and physics constraints become editable keys, simplified within a tolerance.

</details>

<details>
<summary><b>Interactivity</b>: state machines, listeners, bindings, scripts</summary>

- **State machines** with layers (additive layers too), bool/number/string/trigger inputs, animation and 1D blend states, any-state transitions, conditions, exit times, cross-fades with a fade curve, "on complete" hand-offs and inputs set on enter.
- **Live data**: text templates (`{multiplier:0.00}x`) and **input bindings** that drive bone, slot and constraint properties from a number input.
- **Pointer listeners** on hit boxes (down, up, enter, exit, move, click) that set inputs, fire triggers, report events, play sounds, start particles or run scripts.
- **Checks** catch mistakes such as a trigger whose sound only plays when its button is clicked (silent when the game or a page button fires it); the State Machine panel marks the listener.
- **Sandboxed scripts** (QuickJS, memory cap and per-call deadline) with an `ob` API: `onStart`, `onUpdate`, `onEvent`, `onPointer`.

</details>

<details>
<summary><b>Audio</b>: sounds, mixer, lip sync</summary>

- **Sounds** from WAV, MP3 or OGG (embedded or by path), each with a bus, volume, rate, loop and fades.
- Played by **audio keys**, **events**, **state hooks** and **listener actions**; looping sounds fade out when their state or animation ends.
- **Mixer**: named buses with volume and mute, and a master volume. The runtimes emit play / stop / fade commands; the editor, the web player, Godot, Cocos2d-x, the SDL3, SDL2 and SFML samples, Unity, Flutter, Swift (`OpenBoneView`), libGDX and Android (`OpenBoneView`) play them. The Unreal plugin (source only, untested) only emits them.
- **Lip sync** keys a mouth slot's images to a voice recording (see the Fox and Robot examples).

</details>

<details>
<summary><b>Editor</b>: tools, workspace, import</summary>

- **Tools**: select, rotate, translate, scale, **Pose** (drag a bone and its parents bend to follow), create bone, **Pen** (paths and bounding boxes), mesh editing with soft selection (with a strength and a falloff shape), lasso select, typed vertex positions, rotating and scaling selected vertices and mirrored vertices, and **weights** (brush or direct values, a brush shape, lock bones, Smooth, Auto with a reach limit, Prune, Swap) with **bone colours, a weight overlay and vertex pies**. Trace, bind, Auto weights, Smooth and Prune work on several selected meshes at once.
- **Align and distribute** selected bones or parts, as one undo step (keyed in Animate mode).
- **Bones or parts**: the **Bone | Part** switch decides whether dragging a picture moves its bone or the picture itself; parts get their own move, rotate and scale gizmos, and rotating shows the angle live. A **hover preview** outlines what a click will grab, and a **pick filter** rules out bones or parts.
- **Animate from video**: pick a video of a person or record one with the webcam; OpenBone tracks the body on your computer (nothing is uploaded) and keys the arms, legs, spine, head, IK feet and hips, with keys simplified so they stay easy to edit. **Clean up motion** then smooths it, locks the feet and crops it to a loop. Agents can do it too (`animate_from_video`, `smooth_keys`, `lock_feet`, `find_loop`).
- **Problems panel**: every broken reference, warning and hint in the project, most with a one-click fix; **maths in number fields** (`v*2`, `+=15`, `clamp(v, 0, 1)`).
- **Setup and Animate modes**, undo/redo for every change, **Compensate** (move a bone while its children stay put), **multi-selection** of bones and parts (Shift/Ctrl-click, box), flip and rotate parts or bones from the right-click menu.
- **Views**: **3D view** (every part on its own layer in depth, with 3D bones, to check the stacking), **Order view** (the draw order side by side), bones only, mesh wireframes; **lock** and **show only selected** for parts and bones.
- **Photoshop import**: every layer becomes an image, slot and region in place; groups can become bones, or **AutoRig** builds the skeleton from the layer names and overlaps, with leg IK.
- **AutoRig**: one step from image parts (head, arms, legs…) to a posable rig, its bones at the joints.
- **Import from other tools**: skeleton JSON with its texture atlas or images, and DragonBones 5.x projects, open as OpenBone projects with their animations.
- **Folders** for slots, skins, animations, events, constraints and state machines; **Import from project…** to copy animations, skins or a whole skeleton from another file.
- **Skeleton tree** with search, eyes and locks; a viewport you can rotate and mirror (`[`, `]`, `X`), grid, a **pixel grid** at high zoom, rulers, guides and **smart snapping**; for **pixel art**, switch image smoothing off per project and every runtime draws it crisp.
- **Dockable workspace** with **your own saved layouts**, **Play mode** (run it as shipped, with inputs and logs), **Preview**, **Outline** and **Stats** panels; eyes, locks and the camera are remembered per project.
- **Eyedropper** in every colour field. **Command palette** (Ctrl/⌘+K) to find any action by name, tool hints in the status line, **live art reloading** from your paint or audio app, rebindable **keyboard shortcuts** (⌘ on macOS, Ctrl elsewhere), and a live MCP connection.

</details>

<details>
<summary><b>Export</b>: data, images, video, web, engines</summary>

- **Project** (`.obone`) and **data**: JSON or compact **binary** (`.obonb`, about 40% of JSON), with atlas packing (optionally pages per skin, so a game loads only the skins it shows) and clean-up options.
- **Images**: PNG and JPEG (one frame or a ZIP of frames), animated **GIF** and **APNG**, layered **PSD**; **motion blur** for images and video.
- **Video**: **MP4** (H.264), **WebM** (VP9, with transparency where the browser supports it), **MOV** and **AVI**, all with sound.
- **Web**: the `<openbone-player>` component with your animation, a demo page and embed snippets (ZIP), or **one self-contained HTML file**. The player clips to the artboard and fills the screen in full screen; fit, clipping and full-screen fit are export options.
- **Engine packs**: sprite sheets for Unity, Godot 4, Flutter and generic engines, plus WebView packages for Flutter, Android and iOS. For full rigs in an engine, use the native runtimes above.

</details>

## Documentation

The **[OpenBone website](https://openbone.io/)** has step-by-step guides with screenshots (first rig,
animating, animate from video, state machines, audio and lip sync, particles, physics, exporting, MCP, CLI), quick starts
for every engine,
every example running live, and the reference docs below. Its source is [apps/website](apps/website).

- [docs/architecture.md](docs/architecture.md): how the editor, runtime and tools fit together
- [docs/format.md](docs/format.md): the `.obone` / `.obonb` file format
- [docs/runtime-spec.md](docs/runtime-spec.md) and [conformance/](conformance): what a runtime must do, and the tests that prove it
- [docs/mcp.md](docs/mcp.md): the MCP server and its tools
- [docs/engine-exports.md](docs/engine-exports.md): sprite-sheet and WebView engine packs
- [CHANGELOG.md](CHANGELOG.md): what changed in each version
- [CONTRIBUTING.md](CONTRIBUTING.md): how to contribute, the rules and best practices

<details>
<summary><b>Repository layout</b></summary>

| Path | What it is |
|---|---|
| `packages/core` | Document model, the **op registry** (every edit: validated with zod, undoable, replayable), undo/redo store, validation, atlas packing |
| `packages/runtime` | The reference runtime: pose solver, constraints, animation mixing, state machines, listeners, particles, text, audio commands |
| `packages/scripting` | QuickJS-WASM sandbox for document scripts |
| `packages/render-webgl`, `packages/render-canvas` | WebGL2 and Canvas2D renderers |
| `packages/wasm` | The C++ runtime compiled to WebAssembly, with a JavaScript API |
| `packages/player` | `<openbone-player>`, the `Player` class, Web Audio playback, the WebView bundle |
| `packages/pixi`, `phaser`, `three`, `canvaskit`, `engine-kit` | Web engine runtimes and their shared batching |
| `packages/export` | Image, video, ZIP, sprite-sheet and engine-pack exporters |
| `packages/mcp`, `packages/cli` | MCP server (stdio and HTTP, live bridge to the editor) and the `openbone` CLI |
| `apps/editor`, `apps/desktop` | The SolidJS editor and its Tauri 2 desktop shell |
| `apps/website` | The documentation website (Astro Starlight), with live players and screenshots captured from the editor |
| `runtimes/cpp`, `csharp`, `java`, `swift`, `flutter`, `haxe` | Native runtimes and their engine integrations |
| `conformance` | Reference results every runtime is tested against |
| `examples` | The example projects, their art and sound, and the script that builds them |

</details>

## Open-source credits

OpenBone stands on the shoulders of these open-source projects. Thank you to everyone who builds and maintains them. Every dependency is permissively licensed; a test checks the JavaScript ones, and the editor lists them with their versions under **Menu → About OpenBone**.

### Editor, web player and tools

| Project | Used for | Licence |
|---|---|---|
| [SolidJS](https://solidjs.com) | The editor's user interface | MIT |
| [Lucide](https://lucide.dev) | The editor's and the website's icons | ISC |
| [Tauri](https://tauri.app) and its [dialog, fs and opener plugins](https://github.com/tauri-apps/plugins-workspace), [Serde](https://serde.rs) | The desktop app for Windows, macOS and Linux | MIT or Apache-2.0 |
| [Model Context Protocol SDK](https://modelcontextprotocol.io) | The MCP server AI agents talk to | MIT |
| [Zod](https://zod.dev) | Checking MCP tool inputs | MIT |
| [Emscripten](https://emscripten.org) | Compiles the C++ runtime for `@openbone/wasm`; its system libraries are inside the `.wasm` files | MIT |
| [quickjs-emscripten](https://github.com/justjake/quickjs-emscripten) | Sandboxed state-machine scripts on the web | MIT |
| [earcut](https://github.com/mapbox/earcut) | Triangulating traced meshes | ISC |
| [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) | Rendering frames in Node (CLI, MCP) | MIT |
| [Noto Serif CJK JP](https://github.com/notofonts/noto-cjk) (subset) | The font embedded in the Windswept example | SIL OFL 1.1 |
| [gifenc](https://github.com/mattdesl/gifenc) | GIF export | MIT |
| [ag-psd](https://github.com/Agamnentzar/ag-psd) | PSD export | MIT |
| [mp4-muxer](https://github.com/Vanilagy/mp4-muxer), [webm-muxer](https://github.com/Vanilagy/webm-muxer) | MP4 and WebM video export in the browser | MIT |
| [MediaPipe](https://ai.google.dev/edge/mediapipe) Tasks Vision and the Pose Landmarker model | Tracking a body in a video for Animate from video (bundled, runs offline) | Apache-2.0 |
| [idb-keyval](https://github.com/jakearchibald/idb-keyval) | Remembering projects and settings in the browser | Apache-2.0 |
| [esbuild](https://esbuild.github.io) | Bundling the player for web exports | MIT |
| [ws](https://github.com/websockets/ws) | The editor's live MCP connection | MIT |
| [PixiJS](https://pixijs.com), [Phaser](https://phaser.io), [three.js](https://threejs.org), [CanvasKit](https://skia.org/docs/user/modules/canvaskit/) | The web engine integrations, and the editor's 3D view (three.js) | MIT; CanvasKit BSD-3-Clause |
| [FFmpeg](https://ffmpeg.org) | MP4/WebM encoding and MP3/OGG decoding in the CLI and MCP exports, when installed. It is not bundled; it is called as a separate program | LGPL/GPL (not distributed with OpenBone) |

Building and testing use [TypeScript](https://www.typescriptlang.org), [Vite](https://vite.dev), [Vitest](https://vitest.dev), [tsx](https://github.com/privatenumber/tsx) and [pnpm](https://pnpm.io). The full list is in **About OpenBone**.

### Native runtimes

| Project | Used for | Licence |
|---|---|---|
| [QuickJS-ng](https://github.com/quickjs-ng/quickjs) (from Fabrice Bellard's [QuickJS](https://bellard.org/quickjs/)) | Scripts in the C/C++, Swift and Flutter runtimes (vendored) | MIT |
| [nlohmann/json](https://github.com/nlohmann/json) | Reading `.obone` files in C/C++ (vendored) | MIT |
| [godot-cpp](https://github.com/godotengine/godot-cpp) | The Godot 4 GDExtension | MIT |
| [SDL3 and SDL2](https://www.libsdl.org), [SFML](https://www.sfml-dev.org), [GLFW](https://www.glfw.org) | The C++ sample renderers (downloaded at build time, not bundled). SFML 3 brings miniaudio, FreeType, HarfBuzz, SheenBidi, Ogg, Vorbis and FLAC when built from source | zlib (SFML's dependencies: MIT-0 / public domain, FreeType License, MIT, Apache-2.0, BSD) |
| [stb_image, stb_image_write and stb_truetype](https://github.com/nothings/stb) | Loading images, saving screenshots and drawing text in the C++ samples (vendored) | MIT or public domain |
| [Jint](https://github.com/sebastienros/jint) | Scripts in the C# runtime | BSD-2-Clause |
| [MonoGame](https://monogame.net) | The MonoGame renderer and sample | Ms-PL |
| [FontStashSharp](https://github.com/FontStashSharp/FontStashSharp) | Text in the document's fonts in MonoGame | zlib |
| [libGDX](https://libgdx.com) | The libGDX renderer and sample (with gdx-freetype for text) | Apache-2.0 |
| [quickjs-kt](https://github.com/dokar3/quickjs-kt), [kotlinx.coroutines](https://github.com/Kotlin/kotlinx.coroutines) | Scripts in the Java and Android runtime | Apache-2.0 |
| [flutter_soloud](https://github.com/alnitak/flutter_soloud) ([SoLoud](https://solhsa.com/soloud/)), [ffi](https://pub.dev/packages/ffi) | Sound and the native bridge in the Flutter plugin | MIT, zlib; BSD-3-Clause |

The engines themselves ([Unity](https://unity.com), [Unreal Engine](https://www.unrealengine.com) (the plugin for it is source only and untested), [Cocos2d-x](https://www.cocos.com/en/cocos2d-x), [Godot](https://godotengine.org), [Flutter](https://flutter.dev)) are not part of OpenBone; the integrations build against them in your project.

### Art and sound in the examples

The example characters, backgrounds, sounds, music and voices were made with [ElevenLabs](https://elevenlabs.io) ([licence](examples/assets/eleven/LICENSE.md), [Shapeshifter](examples/assets/shapeshifter/LICENSE.md)); the button and the explosion frames with [Canva](https://www.canva.com) ([licence](examples/assets/canva/LICENSE.md)).

## Versions

One version covers the whole repo: `pnpm version:set <major|minor|patch|x.y.z>` updates every package, the editor and the desktop app, and `pnpm version:check` fails when they drift. The editor shows its version, commit and build date under **Menu → About OpenBone**.

OpenBone is made by [UXCentury](https://uxcentury.com).

## Contributing

Contributions are welcome: bug reports, fixes, runtime ports, engine integrations, docs and examples. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the rules (MIT, permissive dependencies only, clean room, one format for every runtime) and the checks to run before opening a pull request. Report security problems privately as described in [SECURITY.md](SECURITY.md).

## Open core

OpenBone (editor, runtimes, player, MCP, CLI) is and stays MIT. A hosted **OpenBone Cloud** (accounts, cloud projects, real-time collaboration, hosted MCP, asset CDN) is planned as a separate service built on these packages. The editor talks to storage through one place (`apps/editor/src/storage.ts`), so a cloud backend can slot in without forking.

## Clean-room note

OpenBone is an independent implementation. It does not use or derive from Esoteric Software's Spine runtimes or editor, or from Rive's editor. Formats, solvers and APIs are our own, built from public math (affine transforms, analytic IK, cubic bézier easing).
