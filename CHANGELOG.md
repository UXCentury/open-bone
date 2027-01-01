# Changelog

OpenBone uses one version for the whole repo (packages, editor, desktop app, native runtimes). Set it with `pnpm version:set <major|minor|patch|x.y.z>` and check it with `pnpm version:check`. Versions follow [Semantic Versioning](https://semver.org): while it's 0.x, minor versions may change the `.obone` format or APIs.

## 0.7.0 (2027-01-01)

- **Two-bone IK reaches its target with uneven scale.** When a bone of the arm or its parent was stretched, squashed or
  sheared, the tip missed the target. Arms with even scale pose exactly as before
  ([#42](https://github.com/UXCentury/open-bone/issues/42)).
- **Timelines can start at their first key** (`delayed`): until then the setup pose, or a lower track, shows. Imported
  skeletons use it, so a part no longer jumps to its first key at the start of the animation. In the editor: select a
  key, then **Keys › Start at the first key** ([#31](https://github.com/UXCentury/open-bone/issues/31)).
- **Transform constraint mixes below 0 work in world space too**: the bones move away from the target. The Inspector and
  the MCP tools accept -1 to 1. A mix key whose easing dips below 0 now has an effect there as well
  ([#33](https://github.com/UXCentury/open-bone/issues/33)).
- **New inherit mode `noRotationStretch`**: ignores the parent's rotation and mirroring but keeps its stretch where it
  shows. Imported bones that ignore rotation and reflection use it
  ([#39](https://github.com/UXCentury/open-bone/issues/39)).
- **Deform keys on weighted meshes can hold an offset per bone** (`layout: "influences"`). Importing no longer averages
  them, so bending parts keep their shape. The keys follow when you change weights or vertices
  ([#41](https://github.com/UXCentury/open-bone/issues/41)).
- Cleaning up animations on export no longer drops IK keys other than the mix because they equal the mix.
- Root motion (C++ and C#) leaves the bone alone until a `delayed` timeline starts.
- API: `inheritKeyed` (TypeScript, C#, Java, Haxe) takes the animation's time as a second argument.
- All of this is in every runtime. Files that use late timelines, the new inherit mode or per-bone deform keys need
  runtimes from this version on; older ones refuse them with a clear message. Three new conformance fixtures:
  `unevenIk`, `signedMixes` and `lateKeys`.
- **More faithful skeleton JSON import**, thanks to [LiyanChen-X](https://github.com/LiyanChen-X):
  - Constraints solve in the right order when the first one omits `order` ([#28](https://github.com/UXCentury/open-bone/pull/28)).
  - 3.8 rotations that cross 180 degrees no longer spin the long way ([#29](https://github.com/UXCentury/open-bone/pull/29)).
  - Masks that name their own slot as the end clip the slots after it ([#30](https://github.com/UXCentury/open-bone/pull/30)).
  - Key and event times are no longer rounded, so stepped changes play on the intended frame ([#32](https://github.com/UXCentury/open-bone/pull/32)).
  - Slot colour and opacity changes keep their easing ([#34](https://github.com/UXCentury/open-bone/pull/34)).
  - Atlas regions with trailing spaces are found, and missing images are transparent ([#36](https://github.com/UXCentury/open-bone/pull/36)).
  - Premultiplied atlas pages keep their soft edges, in the editor, CLI and MCP server ([#37](https://github.com/UXCentury/open-bone/pull/37)).
  - 4.x curves that leave a value and return to it keep their motion ([#38](https://github.com/UXCentury/open-bone/pull/38)).
  - 4.x time handles outside the key span are kept while the curve still moves forward ([#40](https://github.com/UXCentury/open-bone/pull/40)).

## 0.6.3 (2026-12-31)

- MCP: `add_particles` and `update_particles` no longer have `"minimum": null` in their input schema, which made strict
  clients drop both tools ([#26](https://github.com/UXCentury/open-bone/issues/26)).

## 0.6.2 (2026-12-26)

- **Buttons no longer stay in their hover state after a tap** in the iOS, Android and Flutter views, and hovers end when
  the mouse leaves the view on macOS, Android and Flutter.
- iOS and Android: a touch the system cancels (a system gesture, a scrolling parent) no longer counts as a click. In
  Flutter it no longer leaves the button pressed.
- **The same fix in Pixi, Phaser, Godot, Unity and Cocos2d-x**: hovers end when a finger lifts. In Pixi, Phaser and Godot
  they also end when the mouse leaves the canvas or window. A cancelled touch ends the press without a
  click (in Unity only with the legacy Input manager on). The libGDX sample shows how to do the same there.

## 0.6.1 (2026-12-26)

- **The SDL2, SDL3 and GLFW samples draw text**, in the document's own fonts, with outlines, tint, blend modes and
  clipping masks. `--font file.ttf` names a font for documents that ship none. The drawing is one header you can use in
  your own engine: `runtimes/cpp/engines/common/openbone_text.hpp`.
- SDL2 and SDL3 samples: the multiply blend mode no longer brightens the transparent parts of a picture.
- **Smooth text outlines in Unity, MonoGame and libGDX.** They were drawn as shifted copies of the text, which left
  notches around large letters. Each letter now gets a real outline, round and even at any width.

## 0.6.0 (2026-12-26)

### Outlines and glows
- **A cartoon line, a soft glow or both around a whole character** or any group of parts. It follows the outer edge of
  the group as one shape, with no lines where the parts overlap, in every pose and at any scale. Select the parts and
  press **+ Outline**, then set the colour, thickness and glow. **Around** picks a run of slots, a group of parts or a
  slot folder. Key the slot's colour to flash, pulse or fade it.
- Every runtime and engine integration draws it, with the same result. New `outline` attachment and `outlines` file
  requirement ([format](docs/format.md)), `add_outline` for agents, and an `outlines` conformance fixture.

  ![Walker with a cartoon line, the Knight flashing red as he attacks, the star-keeper with a glow that changes colour](docs/outlines.webp)
  ![The outline's settings in the Inspector, with a line and glow around the whole Knight](apps/website/src/assets/screenshots/rig-outline.webp)
  ![The Knight without an outline, with a cartoon line, with a glow, and with a white line around only the front arm and shield](docs/changelog/outlines/outlines.webp)

### OpenBone Lib (the C++ runtime)
- **Installable**: `cmake --install` now writes a CMake package, so a project can use `find_package(openbone)` and link
  `openbone::openbone` (static, C++ and C API) or `openbone::shared` (C API).
- **Prebuilt libraries**: a CI workflow builds it for Linux, Windows, macOS, Android and iOS.
- **Faster playback**: bones are looked up once instead of every frame, and script calls are compiled once. Results are
  unchanged.
- **Benchmark**: `openbone_bench` (C++) and `scripts/bench-runtime.ts` (TypeScript) measure frame time on the same scenes.
- Builds with GCC 10 and older MinGW again.
- The SDL2, SDL3 and GLFW samples no longer download stb: it is in `third_party/stb`.

### WebAssembly
- **`@openbone/wasm`**, a new optional package: the C++ runtime in the browser and Node, for scenes with many skeletons.
  In Chrome, 100 characters with meshes and physics take about half the time or less; simple rigs that spend their time
  in scripts gain little. The TypeScript runtime stays the default.
- `WebGLRenderer.render` takes any `Drawable` (a document and a draw list), not only a `Skeleton`.
- Demos: whole scenes with pointer and sound (`examples/engines/wasm`), and a crowd of 100 characters that switches
  between the two engines (`examples/engines/crowd`).

### Examples
- **Shapeshifter** (`examples/shapeshifter.obone`): an egg, dragon, phoenix, whale, wolf and sword that morph into each
  other. All six share one mesh, so any form can turn into any other with an ordinary state transition. The body stays
  solid while it changes, and streams of its own element swirl around it: lightning, fire, water, ice, crystal or leaves.
  The background is alive too, with floating castles, a sky ship, clouds and lanterns. It has music and sound effects.

### Rendering
- **Shape strokes are drawn everywhere.** The WebGL player and editor, `@openbone/wasm`, PixiJS, Phaser, Three.js and
  CanvasKit, and the Godot, Cocos2d-x, SDL2, SDL3, SFML and GLFW integrations left out the border of a shape. C++ renderers
  get the triangles from the new `expandStrokes`, TypeScript ones from `strokeItem`.
- **Phaser 4.3: a clipping mask no longer cuts what is drawn after it.**
- **SDL2 no longer drops a mesh** whose texture coordinates reach slightly outside the image.
- **Screen blending** in Godot, SDL2, SDL3 and SFML is real screen blending instead of additive, which was too bright.
- Godot: text outlines are as thick as in the other engines (they were half as thick).
- Unity: the importer warns when Unity's import settings shrink an image, which makes it look soft.
- **Flutter: two-colour tint shows the right colours.** Flutter's Impeller renderer ignores the colour filter it relied on,
  so tinted parts came out too bright.
- MonoGame sample: `--screenshot` stops at the requested frame.

## 0.5.0 (2026-12-22)

### Format and runtimes
- **Inverse clipping masks.** A clipping attachment with `inverse: true` hides the slots it clips where they overlap its
  outline and keeps the rest (holes, cut-outs, reveal wipes). Every runtime and renderer supports it: WebGL, canvas,
  PixiJS (8.4+, `setMask({ inverse })`), Phaser 3 and 4, Three.js, CanvasKit, and the C++, C#, Java, Swift, Flutter and
  Haxe runtimes with their engine samples. Draw lists carry `clip.inverse`, and the conformance suite has a new
  `clipping` fixture (`clipInverse: true` in its expected output). Files without the field draw as before.
- MCP and ops: `add_clipping` takes `inverse`, and `update_attachment` can turn it on or off.
- **Eased cross-fades.** A state machine transition's optional `curve` (`"linear"` default, `"stepped"` or bezier
  handles, like key curves) eases its cross-fade, and `AnimationState.setAnimation` / `addAnimation` take a mix curve
  (`TrackEntry.mixCurve`, `AnimationState.defaultMixCurve`). Every runtime supports it; the format change is additive.
- **Interrupted fades no longer pop.** Changing state or animation while a cross-fade is still running keeps the older
  animations fading out under the new one (a chain of up to 8), instead of dropping them. Values only older animations
  key ease back to the pose underneath through the whole chain (runtime spec §5.1a). Uninterrupted fades give the
  same results as before; the `example-knight`, `example-walker`, `example-crash` and atlas conformance outputs
  changed only where a fade was interrupted, and a new `easedMix` fixture covers curves and interruptions.
- MCP and ops: `add_transition` / `update_transition` take `curve` (also `"easeIn"`, `"easeOut"`, `"easeInOut"`).
- **Vertex colours.** A mesh's optional `colors` gives each vertex a colour (`#rrggbb[aa]`), blended across its triangles
  and multiplied with the image, the attachment colour and the slot colour; two-colour tint still applies. Linked meshes
  use their parent's. Draw lists carry them as per-vertex `colors` (runtime spec §8.4). Every runtime and renderer draws
  them, the canvas renderer included, and the conformance suite has a new `vertexColors` fixture. Files without the field
  draw as before.
- MCP and ops: `set_vertex_colors` (one colour for some or all vertices, a two-colour gradient in skeleton coordinates,
  or clear); `add_mesh` / `update_attachment` take `colors`, and changing a mesh's vertices keeps its colours on the
  nearest vertices. `auto_weights`, `smooth_weights` and `prune_weights` take `more` to do several meshes in one step.
- **Skin keys.** A new `skin` timeline switches the skeleton's skin at keys, for costume changes and equipment swaps.
  A key's value is a skin id, or `null` for the skin the game set; the next setup pose puts back the skin from before
  the first skin key, so an animation never leaves its skin behind. In a cross-fade the stronger side wins, like
  attachment keys. Deleting a skin turns its keys into `null`; Import data maps them to skins of the same name.
- **Attachment fades.** An attachment key's optional `fade` (seconds) fades the attachment shown before it into the
  key's one instead of switching at once: the old one is drawn under the new one, with alphas chosen so the background
  never shows through where both cover it (runtime spec §8.4); fading from or to no attachment is linear. A
  state machine script that sets the slot's attachment ends the fade at once.
- Every runtime supports both: the C++, C#, Java, Swift, Flutter and Haxe runtimes and every engine on them; renderers
  need no change, since faded items come with their alpha already applied. The conformance suite has a new
  `skinsAndFades` fixture. Files without either draw as before.
- MCP and ops: `set_keys` and `paste_keys` take `target: "skin"` (skin names or ids, or null) and `fade` on attachment
  keys.
- **Atlas per skin.** Packing with "pages per skin" puts the images only one skin uses on pages of that skin's own
  (`pages[].skin`, `atlas.perSkin`); the rest stay on shared pages. `atlasPagesForSkins(doc, skins)` lists the pages a
  game needs for the skins it shows, and the Pixi, Phaser, Three.js and CanvasKit loaders take `skins` to load only
  those. Every native runtime reads the page skin and has the same lookup. CLI `--per-skin`, MCP `pack_atlas` /
  `export_file` `perSkin`.
- **Save and restore playback.** `instance.saveState()` returns the whole playback as plain JSON (animation tracks and
  their fades and queue, or the state machine's inputs, states and fades, plus physics, particles with their random
  sequence, skin and placement); `restoreState(state)` puts it back, in the same runtime or any other, and the next
  frames are exactly those the original would have drawn. For save games, rollback netcode and handing a character from
  one scene to another. `instance.clone()` copies an instance at the same point. Scripts start again on restore;
  sounds are the host's (runtime spec §13). Every runtime supports it, and the conformance suite has new `restore`
  cases: a snapshot saved halfway through each state machine case (and one animation) that every runtime restores and
  continues.

- **Draw order folders.** A draw order timeline can key just the slots of one folder (`id`: the folder, `slots`: its
  slots): they are reordered among the places they hold, separately from the skeleton-wide draw order and from other
  folders, so a hand going in front of or behind the body doesn't need a key for the whole skeleton. Applied after the
  skeleton-wide order. The conformance suite has a new `foldersAndCircles` fixture.
- **Bounding circles.** A bounding box with `circle: {x, y, radius}` is a circle (scaled by the bone's average scale),
  cheaper to test than a polygon. Point, segment and skeleton-overlap queries and listeners test it exactly; every
  runtime supports it.
- MCP and ops: `set_keys` / `paste_keys` take a draw order folder (`id` and `slots`, which default to the slots in that
  editor folder); `add_bounding_box` takes `radius`, and `update_attachment` sets or clears `circle`.
- **Clipping masks in the SDL2, SDL3, SFML and Cocos2d-x integrations**, which used to draw masked parts whole (a
  campfire's logs covered its flames). They cut masked items on the CPU with the C++ runtime's new `clipDrawItem`,
  inverse masks included, so no stencil buffer is needed.
- **Root motion** in Unity and Godot: tick *Root Motion* (Unity components) or set `root_motion` (Godot
  `OpenBoneSprite`) and the object moves by what the animations key on the root bone (or a bone you pick), with the
  bone held in place; loops keep going forward, fades and blend states mix the movement, flips apply. Each frame's
  movement is also sent as an event / signal, to drive a rigid body or character controller instead. Underneath is
  `RootMotion` in the C# and C++ runtimes.
- **Jetpack Compose** for Android: the new `io.openbone:openbone-compose` library has an `OpenBone(...)` composable
  (document, sources, state machine or animation, inputs, skin, fit, speed) and an `OpenBoneState` handle for inputs,
  triggers and animations, next to the existing `OpenBoneView`.
- **Runtime version check.** A file that uses a feature older runtimes can't draw (inverse masks, vertex colours,
  skin keys, attachment fades, draw order folders, bounding circles, nested skeletons) is written as version 2 and
  lists what it `requires`. Every runtime refuses such a file with an error that names the missing feature, instead
  of drawing part of it; runtimes from before this reject version 2 outright. Files without them stay version 1.
- **Nested skeletons.** Put a whole skeleton from another project in a slot (a character holding an animated prop):
  its bones, parts and animations come in named `name/…`, under the slot's bone, and it plays its own animation on
  its own clock (speed, start, loop). It shows while the slot has an attachment, so keying the slot hides it. Every
  runtime plays it; games switch what it plays with `setNestedAnimation`. Inspector: **+ Nested skeleton…** on a slot.
  MCP: `add_nested_skeleton` (a project path), `update_nested_skeleton`, `delete_nested_skeleton`. New conformance
  fixture `nested`.
- **Mirror a pose or animation** by bone names (armL ↔ armR, left_leg ↔ right_leg, frontHand ↔ backHand): swap the
  sides or copy one onto the other, reflected for front views or as is for side views, with a time shift for walk
  cycles. Timeline **Mirror…** button; ops `mirrorKeys` and `applyPose` `mirror`; MCP `mirror_keys`.
- **Mesh shapes.** Remesh a mesh as a rectangle grid, an ellipse or a strip (for tails and ropes) laid over its image,
  keeping its weights; `addMesh` takes `shape`. Rotate and scale the selected vertices, and add vertices mirrored
  (Ctrl-click adds both sides, or copy the selected ones across).
- **Motion blur** in image and video exports: each frame averages several renders over the time the shutter is open
  before it (colour weighted by coverage, so transparent backgrounds stay clean). Export dialog, CLI
  `--motion-blur 8 --shutter 0.5`, MCP `export_file` `motionBlur`.
- **Additive animation tracks.** A track entry with `additive: true` adds its animation's change from the setup pose on
  top of the tracks below it, scaled by the entry's alpha, instead of replacing them: breathing over a walk, a recoil
  over any pose. Fades between additive entries blend their changes, so they don't pop. `saveState` keeps the flag.
  In every runtime (`TrackEntry.additive`; C API `ob_instance_set_track_additive` and `ob_instance_set_track_alpha`; Godot `set_track_additive`); the conformance suite has
  new `tracks` cases.
- **Skin sets.** Named groups of skins shown together (`skeleton.skinSets`): a hat skin with a coat skin, set by name
  like a skin, from skin keys too. Later skins win where two have the same attachment, and the skin bones and skin
  constraints of all of them are active. Every runtime supports them; a new `skinSets` conformance fixture covers them.
  MCP and ops: `add_skin_set`, `update_skin_set`, `delete_skin_set`.
- **Auto weights reach.** `autoWeights` takes `maxDistance`: bones farther than that from a vertex don't weight it (its
  nearest bone always does), so a mesh near several limbs binds only to the ones it touches.

### Editor
- **Pin rows** to the top of the dopesheet (the pin on a bone's or part's row; remembered between sessions).
- **Keyed only**: in Animate mode, a Skeleton list filter that shows just the bones and parts the current animation
  keys (and their parents).
- **Align and distribute** bones (two or more selected: left, centre, right, top, middle, bottom, and even spacing) and
  parts (in Setup mode, by their bounds), from the Inspector or the command palette, as one undo step. In Animate mode
  aligning bones sets keys (with auto-key on).
- **Brush shapes**: the weight brush and soft selection get a **Shape** (smooth, dome, linear, sharp, hard) with a
  curve preview, and soft selection gets a **Strength**.
- **Reach** for auto weights, next to every Auto weights button.
- **Skin sets** in the Skins list: click a set to show its skins together, toggle skins in or out of it, key it in
  Animate mode. Play mode's skin list includes them.

  ![Skin set "parade" showing three skins together](docs/changelog/week-9/skin-sets.webp)
  ![Animate mode: "head" pinned in the dopesheet, Keyed only on, Align 3 bones](docs/changelog/week-9/pin-align-keyed.webp)
  ![Weights tool: brush Shape with its curve, and Reach for Auto](docs/changelog/week-9/weight-brush.webp)
- Mask Inspector: an **Inverse** checkbox.
- Animate mode, part Inspector: **In "folder"** buttons key the part one place back or forward among the parts of its
  folder, on that folder's draw order timeline. The dopesheet shows it as **Draw order: folder**.
- **Hit circle** button for parts, and a **Circle** preset on bounding boxes; a circle's Inspector has X, Y and Radius
  and **Make polygon**.
- **Mute timelines** in the dopesheet: a row's speaker button (or a group's, for all its rows) skips that timeline in
  the editor's preview. Not saved; Play and exports always use every timeline.
- **Eyedropper** in colour fields: picks a colour from the screen where the browser supports it (Chromium, the Windows
  app), otherwise from the viewport or any other canvas in the editor.
- Transition Inspector: a **Fade curve** list (linear, ease in, ease out, ease in-out, stepped).
- **Last-used curve**: new keys take the curve picked last (in the key curve list, the Key curve panel or the
  timeline's new **New keys** list), remembered between sessions. Keying over an existing key keeps its curve.
- **Frame selection** (<kbd>Shift</kbd>+<kbd>2</kbd>) now fits every selected bone and part, not just the primary bone.
- **Rotate and flip the view**: <kbd>[</kbd> / <kbd>]</kbd> turn the viewport 15° at a time, <kbd>X</kbd> mirrors it and
  <kbd>\\</kbd> resets both (also in the View menu). Tools, picking and snapping work as usual in a turned view;
  rulers hide while it's turned.
- **Several meshes at once.** With more than one part selected, the Inspector's **Meshes** section traces every selected
  image, binds them all to the same bones (**Auto weights**), and smooths or prunes their weights, each as one undo step.
  The **Weights** tool shows every selected mesh and one brush stroke paints them all.
- **Vertex colours** in the mesh Inspector: a colour for the selected vertices (or all), a two-colour **Gradient** in a
  chosen direction (across all selected meshes), and **Clear vertex colours**. Editing or re-tracing the mesh keeps them.
- **Skin keys**: in Animate mode each row of the Skins list has a key button that switches to that skin at the playhead
  (on the default skin: back to the game's skin). Skin keys get their own **Skin** row in the dopesheet.
- **Attachment fades**: an attachment key's panel has a **Fade in** field; the dopesheet draws the fade as a bar after
  the key.
- **Onion skin from another animation**: the onion skin's new **from** list ghosts a pose of another animation in blue,
  at its end, its start or the same time, to line up a transition.

### C#
- Fixed the ambiguous `cref` warning on `OpenBoneRenderer.SamplerState`.

## 0.4.21 (2026-12-19)

### CanvasKit
- `@openbone/canvaskit` works with canvaskit-wasm 0.41 and 0.42, where `Path` is immutable: clipping masks are built with `PathBuilder` there, and with `Path.addPoly` on 0.39 and 0.40. The peer range is now `>=0.39.0 <0.43.0`.

### C++ runtime
- The **SFML** sample is ported to **SFML 3** (C++17, the new event API and renamed types) and builds SFML 3.1.0 with `-DOPENBONE_FETCH_SFML=ON` (CMake 3.28+). SFML 3 plays sound through miniaudio, so the sample no longer pulls in OpenAL Soft (LGPL), and when SFML is built from source its audio dependencies come with it: the sample always has sound.
- New **SDL3** sample (`runtimes/cpp/engines/sdl3`), ported from the SDL2 one: same drawing, mouse input and WAV sound (through an `SDL_AudioStream`); builds SDL 3.4.22 when SDL3 isn't installed.
- The **SDL2** sample builds SDL 2.32.10 (was 2.30.9). It stays for projects still on SDL2.
- The **GLFW** sample builds GLFW 3.5.1 (was 3.4).
- **Cocos2d-x** is marked legacy: Cocos2d-x 4.0 is no longer maintained; Axmol (MIT fork) has a near-identical API.
- **Cocos2d-x:** `OpenBoneNode` now sets its vertex layout, without which a scene showing nothing else could draw no
  OpenBone images or meshes at all, and draws the two-colour tint (slot `dark`) with a small shader of its own; it was
  ignored before.
- The **Unreal** plugin is now described everywhere as what it is: source only, never compiled or tested.

### Packages
- `@openbone/three`: `dispose()` now also calls three's `Object3D.dispose()` (three r186 and later), so `dispose` event listeners fire.
- `@openbone/pixi` is built and tested against PixiJS 8.23; the examples run on canvaskit-wasm 0.42.
- `@openbone/phaser` supports Phaser 3.60+ and Phaser 4 (peer range `>=3.60.0 <5`), from the same import. On Phaser 4 it draws through `OpenBoneBatchHandler`, a render node with the two-colour tint, and sets blend modes and clipping stencils on Phaser's DrawingContext. Phaser 3 keeps its MultiPipeline path. The Phaser demo now runs on Phaser 4 (`OPENBONE_PHASER=3` runs it on Phaser 3.90).

### Godot
- The addon is built with **godot-cpp 10.0.1** for the Godot 4.4 API, so it still loads in Godot 4.4 and every later 4.x. It is tested in Godot 4.4.1 and **4.8**. No GDScript API changes: none of `OpenBoneSprite`'s methods, properties or signals has the same name as a `Node2D`, `CanvasItem`, `Node` or `Object` member, which Godot 4.8 no longer allows.
- **Godot Asset Store.** In Godot 4.7 and later, install OpenBone from the editor's Asset Store. In Godot 4.4–4.6, keep using the AssetLib tab.
- The Android library is linked for 16 KB memory pages, which Google Play requires for app updates from 2027-02-01.
- Building from source: godot-cpp 10 builds one Godot target per CMake configure. Pass `-DGODOTCPP_TARGET=template_release` for a release library (the default is `template_debug`). An addon build configures once per target (see `package.sh`).
- The Linux libraries are built in a manylinux_2_28 container and need glibc 2.28 or newer (2.35 before), so they load on older Linux distributions too.

### C# and Unity
- The libraries target **.NET 10** as well (`netstandard2.1`, `net8.0`, `net10.0`); .NET 8 support ended in November 2026. Tests and the MonoGame sample run on .NET 10.
- The Unity package declares **Unity 2022.3** as its minimum (was 2021.3, which is out of support and no longer accepted by the Asset Store).

### Java, Android and Flutter
- Java runtimes build with Gradle 9.9.4, Android Gradle Plugin 9.5.3 and Kotlin 2.5.0. The QuickJS libraries in quickjs-kt are already aligned for 16 KB pages.
- Flutter plugin: Android Gradle Plugin 9.3.1, iOS 15 and macOS 12 minimums (matching Flutter), flutter_soloud 5.6. CI builds with Flutter 3.50.

### Desktop app
- Tauri 2.13. The Linux .deb, .rpm and AppImage are built in an Ubuntu 22.04 container, so they keep running on the same distributions after GitHub retires its Ubuntu 22.04 runners.

### Tooling
- Install snippets on every page (Maven, Swift Package Manager, Unity git URL) now follow the release version.
- Building from source needs Node.js 22 or newer (TypeScript 6, vitest 5).

### Native runtimes
- QuickJS-ng 0.18.0 (from 0.10.1) in the C++, Swift and Flutter runtimes. Script limits (time per call, memory) work as before.

## 0.4.20 (2026-12-09)

### Editor
- Fixed: **Grid mesh (4×4)** made the picture disappear and showed "Cannot read properties of null". It now turns the picture into a 25-vertex mesh in place, as one undo step.
- Fixed: when an edit failed partway, the viewport and Inspector could keep showing the half-done change (a picture looked deleted though it wasn't). They now show the document as it was before the edit.
- **Animate** with no animations makes one called "animation" and selects it, so the timeline is ready to key straight away. The empty timeline has a **New animation** button in place of instructions.

### Core
- A failed `DocumentStore.transaction` now sends a `rollback` change event, so views redraw from the restored document.

## 0.4.19 (2026-12-09)

### Editor
- **AutoRig.** ☰ Menu → **Auto-rig character…** (or **Groups: Auto-rig** when importing a PSD) builds a skeleton for a character made of separate image parts. Parts are recognised by name (head, torso, pelvis, upper arm, forearm, hand, thigh, shin, foot, with left/right; hair, tail, skirt and cape hang off their usual part) and by where their pixels overlap. Each part gets a bone from its joint to its far end, parts move onto their bones without moving on screen, small details such as eyes share their part's bone, and legs get IK with a foot target. One undo step.
- **Import skeletons from other tools.** Drop a skeleton JSON (the 3.8–4.2 layout) with its `.atlas` and page images, or with its images folder, or a DragonBones 5.x `_ske.json` with its `_tex.json` and `_tex.png`, on the editor (or ☰ Menu → **Import skeleton (JSON + atlas)…**). Bones, slots, skins, meshes and weights, linked meshes, clipping, paths, points, bounding boxes, IK, transform, path and physics constraints, events, image sequences and animations come over, and atlas regions are cut back into separate images. Open it as a new project, or bring its animations, skins or skeleton into this one. Anything that could only be approximated is listed when importing.

### MCP
- `import_skeleton` opens such a skeleton as the project (it finds the atlas or images next to the JSON). `auto_rig` runs AutoRig on the open project's image parts (`dryRun` returns the plan only).

### CLI
- `openbone import <skeleton.json>` writes such a skeleton (atlas or images found next to the JSON) as an `.obone` file, and never replaces an existing one unless `--force`. `openbone autorig <file>` runs AutoRig on a file's image parts (`--dry-run`, `--no-ik`, `--details`, `--slots`, `--root`, `--out`).
- `@openbone/mcp` exports `importSkeletonFile`, `cutAtlasFromDisk` and `partMasks`, for importing and auto-rigging from Node code.

### Examples
- **Aster**, an anime fighter showcase (Menu → Examples…): a turnaround, idle with hair and skirt physics, a three-hit combo and the Nova Strike special, with particle auras, hand-drawn effect sequences, a video-cut finisher explosion, voice lines, sound effects and a looping battle theme with a MUSIC toggle.

## 0.4.18 (2026-12-03)

### Editor
- The Skeleton tree's thumbnail for a sprite sequence shows the frame the slot shows (cropped from its sprite sheet) instead of always the first frame, so slot-machine cells and similar rigs show their own symbol.

## 0.4.17 (2026-12-03)

### Editor
- **New icons.** The toolbar, panels, timeline, menus and dialogs use one icon set ([Lucide](https://lucide.dev), ISC) in place of emoji and text symbols: the same size and stroke everywhere, drawn in the theme's text colour, and bundled with the editor so the desktop app stays offline. Tooltips and labels are unchanged.

### Website
- The landing page's feature cards and the live players' trigger buttons use the same icons, and the guides name buttons by their labels.

## 0.4.16 (2026-12-02)

### Editor
- **Retargeting.** Keys ▾ → **Retarget from another rig…** (or ☰ Menu → Import from project… → **Retarget**) plays another project's animations on this rig, even when its bones are named differently or it's a different size. Each bone here follows a bone there, matched by name, then by body part and side (`thigh_L` ↔ `front-thigh`, `Tail_01` ↔ `tail1`); change any pair in the list. Rotations and moves are copied as changes from each rig's setup pose, and moves are scaled by the rigs' size ratio (or a scale you type). Slots, events and sounds come along as in Import. One undo step.
- **Pose library.** A **Poses** section in the left panel: pose the rig (or select a hand, a face) and press **+** to keep the pose; click it to key it at the playhead in Animate mode, or to make it the setup pose in Setup mode. Alt-click goes halfway. Poses are saved with the project; runtimes ignore them.
- **Additive layers.** In the State Machine panel, a layer can **Add** instead of **Replace**: its bone changes from the setup pose add on top of the layers before it, so a breathing, recoil or head-turn layer works over any walk. The Preview panel can play an animation with another **added on top** to check it.
- Tools that find nothing to change (Close the loop, Offset chain, a pose already in place) no longer add an empty undo step.

### Desktop app
- **Animate from video tracks in the desktop app.** The body tracker asked the webview for WebGL on an offscreen canvas, which WebKit (Linux and macOS) doesn't provide, so tracking failed with "GLctx.activeTexture". It now uses a page canvas.
- **Webcam recording works on Linux.** The webview refused every camera request because nothing answered it; the app now allows the camera (only the camera), which the editor asks for when you click **Use webcam**. macOS builds declare the camera use (`NSCameraUsageDescription`, and the camera entitlement for signed builds).
- An empty webcam recording (a covered camera, or one in use by another app) now says so instead of "The operation was aborted".
- An animation made from video gets the clip's length instead of 0.

### Format (all runtimes)
- State machine layers take `blend: "add"` for additive layers. Implemented in the TypeScript, C++ (and so Swift and Flutter), C#, Java and Haxe runtimes, with a new conformance fixture `layers`. Files without it play exactly as before.
- `skeleton.poses`: the pose library (editor and tools only; runtimes ignore it).

### MCP
- `retarget_animations`; `save_pose`, `apply_pose`, `update_pose`, `delete_pose`; `update_layer`, and `blend` on `add_layer`.
- `import_data` and `retarget_animations` take the other project as a file path (its art paths are made relative to the open project).

## 0.4.15 (2026-12-01)

### Editor
- **Timeline markers.** Double-click the timeline ruler (or **Keys ▾ → Add marker**) to put a named, coloured marker on an animation: *contact*, *passing*, *loop start*. Markers get their own row and a line through the keys; click one to jump there, drag it to move it, double-click to rename or delete it. They're notes for you: runtimes ignore them.
- **Keys ▾ menu** in the timeline bar:
  - **Close the loop…** keys the first pose again at the end (or the last pose at the start) on every timeline where they differ.
  - **Offset chain (overlap)…** plays each bone below the selected one a few frames after its parent, for tails, hair, capes and tentacles. *Wrap to the start* keeps a loop seamless.
  - **Clean up motion…** for captured motion: smooth jitter, lock feet that slide while they stand (on IK-target feet), and crop the take to the stretch that loops best. Animate from video offers it when it finishes.
  - **Crop…** keeps part of an animation (between the first and last marker by default) and moves it to start at 0 without changing the motion.
- **Motion paths.** View → **Motion paths** (<kbd>Shift</kbd>+<kbd>O</kbd>, or **Paths** in the viewport corner) draws where the selected bones' tips travel over the animation, one dot per frame and bigger dots on keys.
- **Typed vertex positions.** With the Mesh tool, X and Y fields show the selected vertex (or the centre of several); type to move them. In Animate mode this keys a deform.
- **Lasso select** for mesh vertices: with the Mesh tool, drag on empty space. <kbd>Shift</kbd> adds, <kbd>Ctrl</kbd>/<kbd>⌘</kbd> removes.

### Format
- Animations may carry `markers: [{ "time", "name", "color?" }]`, shown on the editor's timeline. Runtimes ignore them.

### MCP
- `add_marker`, `update_marker`, `delete_marker`; `sync_loop` (close a loop), `stagger_keys` (offset a chain for overlapping motion, with wrap-around for loops) and `crop_animation`.
- Clean-up for captured motion: `smooth_keys`, `lock_feet` (returns the foot contacts it found) and `find_loop` (the best looping range; `crop: true` crops to it and closes the loop).

## 0.4.14 (2026-12-01)

### Editor
- **Animate from video.** Timeline → **From video…** (or ☰ Menu → Animate from video…): choose a video of a person, or record one with the webcam, and OpenBone tracks the body and keys the skeleton to it. Limb bones point along the arms and legs, a spine, neck and head follow the body, IK targets follow the ankles and wrists, and the hips bone carries the body's movement (or keeps it in place for a cycle). Which bone follows which body part is guessed from the bone names (front-/back- and left/right), and can be changed before animating. Keys are simplified within a tolerance and smoothed against jitter; one undo step. Tracking runs on your computer with MediaPipe's Pose Landmarker (Apache-2.0), bundled with the editor, so it works offline and nothing is uploaded. **Save tracking…** keeps the tracked body as a `.pose.json` file to map again later.

### MCP
- `animate_from_video` tracks a video in the connected editor and keys the skeleton (mapping, root motion, mirror, smoothing and tolerance options; `saveTrack` keeps the tracking). `animate_from_pose_track` keys from a saved track without the editor. The live bridge gained request/reply messages for work only the editor can do.

## 0.4.13 (2026-11-26)

### MCP
- Tools whose schemas used fixed-length tuples now describe them as arrays with a fixed length: `set_keys`, `paste_keys` and `move_key` (the bezier `curve` handles) and `add_particles` / `update_particles` (the `[min, max]` ranges). Tuples were sent as the draft-07 form `items: [...]`, which clients that validate tool schemas as JSON Schema 2020-12 (the Claude API among them) reject, dropping the whole tool. Accepted values are unchanged. Contributed by dante-pol (#11).

## 0.4.12 (2026-11-25)

### Format (all runtimes)
- **Pixel art: no image smoothing.** A new document setting `textureFilter: "nearest"` draws every image with hard pixel edges when scaled, instead of blurring it (`"linear"`, the default, keeps today's smoothing). Atlas pages follow it unless the atlas sets its own `filterMin` / `filterMag`. Honoured by the editor, Play mode, the web player and every web renderer (Canvas, WebGL, Pixi, Three, Phaser, CanvasKit), GIF/video/`render_frame` output, and the native runtimes: C++ (Godot, SFML, Cocos2d-x, and so Swift and Flutter), C# (MonoGame, Unity), Java (libGDX, Android) and Haxe. The native runtimes now also apply the atlas's own filter and wrap settings. See [docs/format.md](docs/format.md). Requested in #10.

### Editor
- **Smoothing** switch in the Document inspector and the viewport's grid menu (▾), and a command in the palette.
- **Pixel grid**: one line per artboard pixel once you zoom past 600%. Turn it on in the grid menu (▾) or the palette.

### MCP
- `set_document` takes `textureFilter`.

## 0.4.11 (2026-11-23)

### Format (all runtimes)
- **Transform constraint property mapping.** A transform constraint can now drive any property from any other instead of copying the target: `map: [{ from, to, scale, offset, min?, max? }]` with `rotation`, `x`, `y`, `scaleX`, `scaleY` and `shearY`. A slider bone's x can turn a dial, a wheel's rotation can squash a spring, and results can be clamped. Mappings to the same property add up; `localSource` reads the target in local space while the bones are written in world space (or the other way round); `relative` works on changes from the setup pose. Editor: Inspector → Transform constraint → Mapping. MCP: `add_transform_constraint` / `update_transform_constraint` take `map` and `localSource`. See [docs/format.md](docs/format.md#transform-property-mapping).
- **Volume-preserving stretch.** `volume` on IK constraints and physics constraints makes a bone thinner as it stretches and wider as it squashes (its width scales by 1 / the stretch), for squash and stretch. Editor: a Volume checkbox next to Uniform (IK) and Stretch (physics). MCP: `volume` on the IK and physics tools.
- Implemented in the TypeScript runtime and the C++ (and so Swift and Flutter), C#, Java and Haxe runtimes. A new conformance fixture `mapping` covers both features (23 files, 102 cases). Files without the new fields play exactly as before.

### Editor
- **Bake constraints into keys.** Timeline → Bake… keys the bones as they are after IK, transform, path and physics constraints (and sliders) over a range, at a chosen rate, with near-linear keys simplified away, and keys those constraints off so the motion isn't applied twice. Use it to turn physics into keys you can edit, or to hand a rig to an engine without constraints. One undo step. MCP: `bake_constraints`.
- **Problems panel** (bottom dock, next to Activity): every broken reference, warning and hint in the project, filterable, with the error count on its tab. Click a problem to select what it's about; many have a one-click fix (delete a slider whose animation is gone, remove keys left pointing at deleted bones, swap a reversed clamp, delete an unused image, font or empty skin, turn on a mix a mapping needs). Fix all applies them in one undo step. MCP: `validate` returns the same fixes (`fix.tool` + `fix.args`), and `hints: true` adds the hints; the new `remove_broken_keys` tool cleans animations.
- **Maths in number fields.** Type `v*2`, `+=15`, `/=2`, `clamp(v, 0, 1)`, `90 - v` or `sin(30)*40` into any Inspector number (`v` is the current value; trig in degrees). Up/Down step the value, Shift steps ×10. Invalid input is outlined instead of being turned into 0.
- **Play runs the state machine after an MCP load.** When the MCP server sent the editor another project, the state machine chosen in the previous project stayed selected, so Play ran the first animation instead and no button, listener or script reacted. Play now uses the project's state machine, and opening another project lets Play pick again.
- **Web editor: Choose folder for a project's art.** A web page can't read the files next to a project it opened, so images, sounds and fonts stored beside the `.obone` showed as placeholders after ☰ Menu → Open or a reload. The editor now offers **Choose folder** and reads them from the project folder you pick (the desktop app reads them itself).

## 0.4.10 (2026-11-23)

### Desktop app
- **Projects opened through MCP are listed in Open recent.** When the MCP server sends the editor a project it opened from a file, that file goes to the top of ☰ Menu → Open recent, like a project opened from the menu. Before, only projects opened or saved from the menu were listed, so Open recent stayed empty if you worked through MCP.

## 0.4.9 (2026-11-23)

### Desktop app fix
- **A project's art stays after connecting to MCP.** An MCP server that takes over your open scene has no file of its own, so when it sent the scene back (on a reconnect, or with the agent's edits) the editor forgot which folder the project's images, sounds and fonts are in. The autosave then lost it too, and the next start showed blank parts with "open it again with ☰ Menu → Open". The editor now keeps the folder for the same project, and ignores its own scene sent back unchanged. To recover an affected autosave, open the project once with ☰ Menu → Open or Open recent.

### Examples
- **Pearl of the Deep** (`examples/slot`): an original underwater slot built entirely through the MCP server, with art, sound effects and music generated with ElevenLabs. 3×3 reels plus a Depth reel of multipliers, paylines, wilds, a sea serpent guardian on a mesh spine, and a scripted spin. Demo credits only; `seed` and `force` inputs make spins repeatable.

## 0.4.8 (2026-11-20)

### Desktop app fix
- **Desktop app: binary exports save again.** The app was only allowed to write text files, so after you picked where to save, ZIP exports (sprite sheets for Unity, Godot, Flutter and others, WebView packages, runtime data), `.obonb` files, videos and GIFs, and the images copied by Save and Save to folder were refused. It may now write any file and create folders in your home folder (still not `~/.ssh`, `~/.gnupg` or `~/.aws`). A test checks that every file function the editor uses is allowed.

## 0.4.7 (2026-11-20)

### Desktop app
- **Open recent:** ☰ Menu → Open recent lists the last 10 projects you opened or saved, newest first, with their folder; the open one is checked. A project that was moved or deleted is taken off the list when you pick it, and Clear recent projects empties it.
- **Desktop app: a project's art comes back after a restart.** The editor reopens your last project from its autosave, but images, sounds and fonts stored next to the project file (like `assets/arm.png`) stayed blank, because the autosave didn't know which folder they were in. It now remembers the folder of the project you opened or saved, or of the MCP server's project, and reads them from there again. An autosave from an older version says to open the project again (☰ Menu → Open) instead of showing empty parts silently.

## 0.4.6 (2026-11-16)

### Editor
- **See what an MCP agent is doing, live.** Every edit an agent makes lights up what it touched: bones glow along their length with a ripple at the joint, parts glow around their outline, and the edit's name ("Update bone “head”") floats up from the spot. The same bones and parts flash in the Hierarchy, and a pill next to Live MCP shows the agent's latest action while it works. Your own edits don't light up; reduced-motion settings turn the animations off.

## 0.4.5 (2026-11-16)

### Editor and desktop app fixes
- **Connecting to MCP asks before replacing your scene.** When the MCP server already has another project open, the editor asks whether to open the agent's project or send your scene to the agent; an empty project on either side is resolved without asking. Sending your scene detaches the server from its project file, so autosave never writes your scene over it. This also covers MCP servers from before this version, which always sent their own project.
- **Desktop app reads project files in hidden folders** (such as `.claude`), except `~/.ssh`, `~/.gnupg` and `~/.aws`, and says which files it couldn't read instead of skipping them silently.

## 0.4.4 (2026-11-16)

### Editor fixes
- **Connecting to the MCP server keeps your scene.** A server with no project yet takes over the editor's open scene and waits for the agent, instead of replacing it with an empty one. A server already working on a project still sends that project. The server also no longer sends an editor's own scene straight back to it (which reset its undo history).
- **Audio rows play in the Inspector's player.** ▶ on a sound or audio file selects it and plays it in the Inspector (waveform and time), turns into ⏸ while it plays, and shows ■ to stop. The row and the Inspector control the same sound.

## 0.4.3 (2026-11-13)

### Desktop app and editor fixes
- **Every editing command works again in the desktop app and production web builds.** Since 0.3, the bundler dropped the op modules the editor didn't import a name from, so importing sound, animating, editing state machines, images or fonts failed with `Unknown op "addAudio"` (and 110 others). Dev builds were never affected. A test now bundles core as the production build does and checks that every op is in it.
- **Drag and drop imports by type, anywhere on the window**: images, numbered sequences, sprite sheets (JSON), PSD, ZIP, sounds, fonts, and `.obone` / `.obonb` (opens Import from project). Files it can't import get a message. A drop no longer replaces the editor with the file (a media player or an image). The desktop app on Linux and macOS reads the dropped files' paths natively (inside your home folder); Windows uses ordinary HTML drops.
- **Linux AppImage plays sound, and importing an MP3 no longer turns the window white**: it now bundles GStreamer's LGPL core, base and good plugins (MP3, OGG, WAV, FLAC and audio output), and nothing GPL.
- **Audio section**: a × on sounds, buses and audio files. The confirmation names what else goes (sounds using the file, audio keys, state sounds, listener actions, event sounds); undo restores it.

## 0.4.2 (2026-11-12)

### Embedded fonts
- **Fonts travel with the document**: a new `fonts` list holds font files (TTF/OTF; WOFF/WOFF2 on the web), embedded or next to the project like images and sounds. A text whose font list names one of their families draws with it (the face nearest its weight) before any installed font, so text looks the same in the editor, the web player, exports and every runtime, Japanese included, whatever the device has installed.
- **Editor**: a Fonts section (add with + or drop TTF/OTF files on the viewport; the family, weight and style are read from the file), a font inspector with a live sample, and a **Project font** picker in the Text inspector that puts a document family first in the text's font list (or adds a new font file). Saved, bundled, exported, imported from other projects and sent over the MCP bridge like other assets.
- **Web player and engines**: the player, Pixi, Phaser, Three and CanvasKit load document fonts (FontFace) before the first frame, and cached text redraws once they arrive.
- **Every native runtime** reads `fonts` (C++ and the C API, C#, Java, Haxe, Swift, Flutter) and its integrations draw with them: Godot, Cocos2d-x, SFML, Unity, MonoGame, libGDX, Android and Flutter. The font list is walked in order as in CSS: a document family wins, an installed family listed before it wins, others are skipped. Unity writes embedded fonts to `<document>.fonts/` as Font assets during the same import, so batch-mode builds get them too.
- **MCP and CLI**: `import_font {path}` (family read from the file), `add_font` / `update_font` / `delete_font`; `render_frame`, GIF and video exports draw with document fonts; exports with `embed` embed them; `get_summary` lists them.
- **Windswept** carries subsets of Noto Serif CJK JP (Regular and Bold, SIL Open Font License, about 30 KB each), and all its texts list that family first.

### Checks
- **Trigger sound check**: `validate` warns when a button plays a sound and fires a trigger, but nothing the trigger leads to makes a sound, so firing it from code or a page button is silent (the bug Windswept's gust had). The State Machine panel shows a ⚠ on that listener. Unused document fonts and fonts without a file are reported too.

### Export and Play mode
- **Display options in exports**: Website and WebView exports get Fit (contain, cover, auto, actual size), Clip to the artboard, and (website) Full-screen fit, written to the page's player. Also `fit` / `clip` / `fullscreenFit` on MCP `export_file` and `--fit`, `--no-clip`, `--fullscreen-fit` in the CLI.
- **Play mode**: a Fill fit (cover) next to Fit and 1:1, and a Clip toggle to see art placed past the artboard's edges.
- Website and WebView exports embed the document's sounds and fonts too (relative sound paths used to stay relative and miss in the package).

### Godot
- **No sound leaks at exit**: quitting while looping sounds played leaked their streams and playbacks ("ObjectDB instances leaked", "resources still in use"). Stopping a voice now also detaches its stream.
- **Text in the document's fonts, with outlines**: text used Godot's default font and ignored outlines. Each text now uses its own family list ("Noto Serif JP, Georgia, serif") as a `SystemFont` (installed families, generic `serif` / `sans-serif`, per-glyph fallback for other scripts) and draws its outline under the fill, matching the web player.
- **Document set in the Inspector loads**: an `OpenBoneSprite` saved in a scene with *Document* set showed nothing (the path was emptied when the node entered the tree); only `load()` from code worked. The addon's CI check now covers a saved scene.

### MonoGame
- **Document fonts**: the fonts a document embeds or names beside it (`fonts`) are registered when it loads, so its text looks the same whatever is installed; a family with several weights gives each text the closest one. `FontStashTextRenderer.Register(family, bytes, weight)` adds fonts from code. The C# runtime reads `Document.Fonts` (`.obone` and `.obonb`) with the shared matching rule in `Document.PickFont`.
- **Text**: text attachments weren't drawn unless the game supplied content-pipeline SpriteFonts. `OpenBoneMonoGame` now draws them by default in the document's own fonts, loaded at runtime with FontStashSharp (zlib licence): `FontStashTextRenderer` finds each family among registered and installed fonts (font collections such as `.ttc` included), sizes them by em like CSS, and draws outlines under the fill.

- **Clips to the stage**: `OpenBoneMonoGame.ClipToStage` (on by default) draws only inside the artboard with a scissor rectangle, like the web player, so art placed past its edges no longer shows around it; `OpenBoneRenderer.Clip` takes any screen rectangle. The sample toggles it with C (`--no-clip` starts with it off).

### Unity
- **Document fonts**: embedded fonts are written once to a `<document>.fonts/` folder and imported as Font assets, fonts at a relative `src` are referenced from the project, and texts use them for their families before installed fonts, at the closest weight.
- **Text in the document's fonts**: every text used Unity's built-in sans font. Each text now uses its own family list as a dynamic OS font (the installed families in it, with `serif` / `sans-serif` / `monospace` mapped to the system's usual fonts), so Windswept's serif titles and Japanese labels look as in the editor. Setting `TextRenderer.Font` still uses one font for everything.

### Cocos2d-x
- **Text**: text attachments were skipped. `OpenBoneNode` now draws them as `Label` children with their outline, in the document's fonts (`setFontFile` for fonts you ship; fontconfig on Linux; the system font by family elsewhere).
- **No dark edges on art**: Cocos2d-x premultiplies PNGs as it loads them, but the node blended them as straight alpha, so semi-transparent edges (a mouth frame over skin) showed a dark outline. Premultiplied textures now blend as premultiplied, with the vertex colour to match.
- **No crash on exit**: with a one-shot sound playing, quitting crashed. Stopping a sound can run its finish callback at once (FMOD on Linux), which removed it from the node's voice list while that list was being walked. Voices now leave the list before they're stopped, and sounds stop when the node leaves the scene.

### SDL2 sample
- **Smooth edges**: textures are filtered (SDL's default is nearest-pixel) and their transparent pixels take their neighbours' colour (`openbone::assets::bleedTransparentEdges`, in the shared engine helpers), so edges no longer pick up a dark rim. `--out` screenshots render through a hidden window with the GPU renderer, like a window does, falling back to the software renderer without a display.

### SFML sample
- Text outlines (`sf::Text` outline thickness), so outlined titles stay readable.

### libGDX
- **Text in the document's fonts**: text drew with libGDX's built-in bitmap font, so Japanese and other non-Latin text showed as boxes and every text looked the same. `OpenBoneRenderer` now renders text through FreeType (`gdx-freetype`, Apache-2.0) with `OpenBoneFonts`, which resolves each text's family list to registered or installed fonts (the first that has all its characters) and makes glyphs on demand; outlines match the web player. Add `gdx-freetype-platform` natives for your platform; `new OpenBoneRenderer(bitmapFont)` keeps the old behaviour.

## 0.4.1 (2026-11-12)

### Web player
- **Clips to the artboard** by default, like a camera: art placed past the artboard's edges (scenery bleed, birds flying in) no longer shows in the bars around it, the bars stay transparent and clicks there are ignored. `clip="false"` (or `clip: false`, `data-clip="false"` in WebView bundles) draws the whole canvas as before.
- **Full screen fills the screen**: while the player or a parent is full screen it uses `fullscreen-fit` (default `auto`: cover when that crops at most 15% of the artboard, contain otherwise, so buttons near the edges are never cut off on a very different screen shape). New `auto` fit for `fit` too; `setClip`, `setFullscreenFit` and `currentFit` on the player.

## 0.4.0 (2026-11-11)

### Website
- **[openbone.io](https://openbone.io)**: documentation with guides, editor screenshots and live examples you can play (with sound after a tap).

### Editor
- **Activity panel** (bottom dock): every edit with who made it (you, an AI agent over MCP, the editor), MCP connects and disconnects, files received from the MCP project folder, and errors, with filters (All, MCP, You, Errors). Repeats in a row are counted instead of listed, and the tab shows a badge for new entries.
- **Connect an AI agent**: the **{ }** button next to Connect MCP (and ☰ Menu → Connect an AI agent) shows the MCP config JSON for Claude Desktop, Cursor and other clients, the `claude mcp add` command and the HTTP command, each with a Copy button. On desktop it can open the current project when the server starts.
- **Update checker**: ☰ Menu → Check for updates (and a button in About) asks GitHub for the latest release. When there is a newer one, an **⬆ Update** button appears in the toolbar: on desktop it downloads the installer for your system (Windows .exe, macOS .dmg, Linux AppImage), on the web it opens the release notes. The desktop app also checks once a day.
- **Play mode**: a Sound row mutes or unmutes everything or one bus, like a page's controls would.
- **Bool inputs can mute a bus** ("Mutes sound" in the input's dialog): while the input is true, that bus (or all sound) is muted, whoever sets it (your app, page buttons, listeners, scripts); mute actions on that bus set the input too. Every runtime applies it (C++ with Godot, Swift and Flutter, C#, Java, Haxe), and the Windswept example uses it for its music and sound-effect buttons, so `setInput("musicOff", true)` from outside the artboard mutes the music.

### Web player
- No AudioContext is created before the first click, tap or key press, so browsers don't warn about blocked audio.
- Sound controls outside the artboard: `player.setBusMuted("music", true | false | "toggle")`, `toggleBus(bus)`, `isBusMuted(bus)`, `buses` and `setMuted(muted)` on `Player` and `<openbone-player>`; `OpenBone.setMuted` / `OpenBone.setBusMuted` and the `setMuted` / `setBusMuted` bridge commands for WebView hosts. They stay in step with mute buttons inside the artboard. Exported demo pages get a mute button for all sound and for each bus.

### Native runtimes
- Mute a bus from outside the artboard: `Instance::setBusMuted` / `isBusMuted` (C++), `ob_instance_set_bus_muted` / `ob_instance_bus_muted` (C API), `SetBusMuted` / `IsBusMuted` (C#), `setBusMuted` / `isBusMuted` (Java, Haxe, Swift, Dart).

### MCP
- **Live editing with sounds and images**: projects the server saved keep relative paths to their art and sound, which the editor couldn't load (silent sounds, missing pictures, load errors). The bridge now sends those files to the editor, and again when they change on disk.
- `add_input` / `update_input` take `mutes` (a bus, `"master"` or `""`).

## 0.3.0 (2026-11-11)

### Editor
- **Your own layouts**: Menu → Layout → "Save current layout as…" keeps where every panel is docked, its tabs, splits and sizes under a name; your layouts are listed at the top of Menu → Layout (the current one ticked) and switch in one click, with Rename and Delete. They are kept by the editor, so they work in every project, and are in the command palette too.
- The toolbar stays on one row from 1280 px up: the pick filter and the view options (Bones, Mesh, Attachments, Order, 3D) are compact drop-downs (**Pick ▾**, **View ▾**, whose labels show anything unusual, like "Pick: Parts" or "View: 3D"); on narrower windows the add buttons fold into **+ Add ▾**, "Connect MCP" shortens to "MCP", and the file name and ⌨ button make room.
- **Your own particle presets**: "★ Save as preset…" in the particles Inspector keeps an emitter's settings under a name (in the editor, so in every project); they appear with a ★ in "+ Particles…" and "Apply preset…", and "Delete a preset…" removes one. A preset that uses an image as its particle uses the image of the same name in the open project (round particles if there isn't one). **+ Particles… → Custom…** starts an emitter from nothing, a built-in or your own preset, with any project image as the particle, in one step.
- **Weights tool view** (Pies / Overlay / Selected, remembered): each bone gets its own colour, shown as a swatch on the mesh's bone chips (click it to paint that bone). **Overlay** tints the mesh with every bone's colour blended by the weights as a smooth gradient (off: the painted bone's weights as a smooth heat map, blue 0 → red 1); **Pies** draws a pie of every bone's share on each vertex; **Selected** limits the pies to the selected vertices. With vertices selected, each bone chip shows its average share of them.
- **Free-form deformation (FFD)**: the Mesh tool works in Animate mode. Dragging vertices (or the arrow keys) keys a deform at the playhead, so an image can stretch, squash, bend and bounce over time; the mesh itself is untouched. Works with weighted meshes (the vertex lands exactly where it is dropped in the current pose) and soft selection; Delete puts the selected vertices back in that key; adding and removing vertices stays in Setup mode.
- **Command palette** (`Ctrl/⌘+K` or `Ctrl/⌘+Shift+P`): search every action by name and run it, with its key shown, including the right-click actions for the selection (part and bone transforms, lock, trace mesh, show only this).
- **Hover preview**: with the Select / Move / Rotate / Scale / Pose tools, what a click would grab gets a dashed outline (a part) or a glow (the bone that would move), and the status line names it. **Pick filter** in the toolbar (Pick: Bones / Parts, remembered) rules out bones or parts for viewport clicks.
- Shift-press on something already selected starts a drag (Shift then snaps it); only a Shift-click without moving takes it out of the selection.
- Each tool's status line says what it does and what Shift / Ctrl change (for example "Ctrl/⌘-click: add a vertex"), plus the palette's key.
- Right-click a part for **Trace mesh…**, **Edit mesh points** and **Re-trace outline…** (they were only in the Inspector).
- The view is remembered per file: eyes, locks, show-only-selected and the camera (pan and zoom) come back when a project is opened again.
- The grid and origin lines are drawn over the art (they are for lining parts up) and under the bones and handles; they used to be hidden behind the pictures. `@openbone/render-canvas` has a `beforeOverlays` hook for this.
- **Lock** (Skeleton tree, a lock next to each eye; `L` for the selection; right-click → Lock): a locked bone or part can't be clicked in the viewport or the 3D view, so the background stays put while you work on the character. A locked bone locks everything under it (shown dimmed); select locked items in the tree. View menu → Unlock all. Editor-only, like the eyes.
- **Show only selected** (`Shift+H`, the ◎ button in the Skeleton header, right-click → Show only this): hides every part except the selection (a selected bone keeps everything under it); press again for **Show all**, which brings back the eye states from before.
- **Bone | Part switch** (toolbar next to Comp, shortcut `A`, remembered): in Setup mode it decides what dragging a picture transforms with the Move, Rotate and Scale tools. **Bone** moves, rotates or scales its bone; **Part** moves, rotates or scales the picture itself, around its origin, even where the bone is drawn across it (clicking a bone away from any picture still grabs the bone). In Part mode selected parts turn or scale together around the grabbed one, Shift snaps to 15° / 10% steps, each drag is one undo step, and the viewport status shows `SETUP · PARTS` and the angle or percentage. Animate mode always poses bones. In Part mode a selected part is highlighted on its own and gets its own gizmo at its origin (the point it turns and scales around): a dashed orange ring with a dot showing where the part points (Rotate), red / green handles along the part's own axes (Scale), arrows (Move); they can be dragged from outside the picture. The bone's handles are hidden. While a ring is dragged (a part's or a bone's), a wedge shows the turn and a label the change and the result (`+40.1° · 130.1°`); scaling a part shows its percentage.
- Mesh tool cursors: holding Ctrl/⌘ shows a crosshair with a plus where a click adds a vertex, and hovering a vertex shows a move cursor.
- **Re-trace outline…** works on weighted meshes: the new mesh is bound again to the same bones, with as many influences per vertex as before (it was disabled with no explanation). Linked meshes, and meshes other meshes link to, say why they can't be re-traced.
- **Select several parts**: Shift+click adds a part to the selection (or takes it out), Ctrl/⌘+click takes it out, in the viewport, the Skeleton tree and the 3D view (bones worked this way already; in the 3D view Alt+Shift+click adds bones). Every selected part is outlined; dragging one of them with the move tool, or the 3D gizmo, moves them all by the same offset, and the 3D gizmo's Z arrow moves them through the draw order together, each as one undoable edit.
- **3D view** (View → 3D view, toolbar, `Shift+Z`): the scene as a stack of layers you orbit around, like an engine's scene view. Every part sits on its own outlined plane, spaced by draw order; the bones are solid, lit 3D bones at the depth of the parts they carry; an inset shows the normal front view. A move gizmo sits on the selection: red X and green Y move a part (its image on its bone, Setup mode) or a bone (setup pose, or a key in Animate mode), blue Z moves a part through the draw order; Shift snaps to 10 px. Press a part to select it and drag it through the stack to change its draw order (one undoable edit, previewed live, also in the front inset); drag empty space to orbit; Alt+click selects the bone under a part. Depth spacing, outlines, bones and scenery can be toggled. It follows the live pose in Setup, Animate and Play. three.js loads only when the view opens (needs WebGL).
- **Order view** (View → Order view, toolbar, `Z`): the character turned to face you, with the draw order as left-to-right depth. Every part stands in its own column at its real height, from the back-most on the left to the front-most on the right, so a part in the wrong layer stands out; drag a part left or right to move it in the draw order (one undoable edit). Backgrounds that span the artboard are left out.
- **Attachments** toggle (View → Attachments, toolbar, `H`): hide every attachment and show only the bones, on a dark artboard so they stay readable.
- Pen tool (`N`, ✒ in the toolbar) for paths: click to place knots, drag to pull out handles, click the first knot to close, Enter or Esc to finish. It creates a slot and path on the selected bone, or, with an end knot of an open path selected, keeps drawing that path. Drag anchors (handles follow) and handles; handles are smooth, mirrored or broken per knot (Alt-drag breaks a handle, Alt-drag an anchor pulls out new ones, right-click a knot to pick a mode or reset its handles). Click the curve to add a knot without changing its shape, Delete removes knots, the panel and context menu toggle Closed. Anchors snap like bones. Weighted paths are re-bound through their bones when knots move; in Animate mode dragging knots keys the path's deform. Paths draw in their colour, the selected one highlighted, and not at all when their slot is hidden.
- Inspector: "Bind knots to bones" for paths (selected knots or all: bind by distance or 100% to a bone, per-bone weight sliders, Unbind).
- Bounding boxes: edit points with the Pen tool (drag, click an edge to add, drag inside to move all, Delete), a colour, a translucent fill in the viewport, "Trace from image…" (wraps the box round the visible pixels of an image or mesh, with a corner count) and Rectangle / Ellipse presets. Undoable, one step per edit.

### Examples
- Knight and Walker: limbs are layered the way the art is drawn (upper arm over the forearm's open top, thigh over the shin's top, boots under the shins), the knight's shoulders sit in the breastplate's armholes, his knee guards sit at the knees, the cape hangs from behind the shoulders (no floating clasp), the helmet sits on the shoulders, and the far hand is a mirrored fist so he has a left and a right hand.
- `openbone render` no longer draws click areas (bounding boxes) into the picture; `--bounding-boxes` shows them.

### Format
- Bounding boxes take an optional editor `color`. `updateAttachment` with `weights: null` unbinds a path.

### Runtimes
- Unity: text outlines are drawn (TextMesh has none: a ring of outline-coloured copies under the fill, like MonoGame); outlined titles and subtitles lost their stroke before.

### MCP
- **Video exports with sound, and MP4 / WebM** (`export_file`, `openbone export`): AVI and MOV carry the sound the animation or state machine run plays (music, ambience and voice started by states, keys, events and buttons, with fades, loops, buses and mutes), mixed by the new `mixAudioCommands` in `@openbone/export`; new `mp4` (H.264 + AAC) and `webm` (VP9 + Opus) formats. WAV sounds decode in-process; MP3/OGG/FLAC and the MP4/WebM encoders use `ffmpeg` from the PATH when it is there (not bundled). `audio: false` / `--no-audio` leaves the sound out.
- Single-frame PNG/JPEG exports of a state machine run step through to the frame, so inputs fired before it take effect (a trigger at 0.5 s showed no effect in a frame at 2 s).
- **`export_file` `embed: true`**, and `openbone export --embed` (obone, json, obonb): every image and audio file goes inside the file as data, so a copy opens on its own anywhere. The web editor can't read files next to an opened file, so a plain copy elsewhere showed every image missing.
- **Mute buttons**: new listener action `setMute {bus, muted: true | false | "toggle"}` (`bus: null` = everything) mutes a bus while playing; the runtime emits a `mix` audio command and `@openbone/player` applies it on top of the saved mix. The editor's listener form has toggle mute / mute / unmute (bus). Every native runtime has it too: C++ (the C API gains `OB_AUDIO_MIX` and a `muted` field appended to `ob_audio_command`; the engine samples' mixer, Godot and Unreal apply it), Swift and Flutter (new `mix` command case; their players apply it), C# (MonoGame and Unity players), Java (libGDX and Android through the shared mixer) and Haxe; the conformance suite's `interactive` fixture checks it in all of them.
- **`process_image`**: art prep without leaving the MCP. Ops `keyColor` (flat background out, soft edges, background tint removed from edge pixels, green/blue-screen `despill`; `keepBrighterThan` keeps white details; a large `softness` keys glows off black), `differenceMatte` (cut an object out by comparing with a copy where it is painted out, e.g. a tree, so it can sway on its own layer), `trim`, `crop`, `resize`, `flip`, `featherEdges` (seamless tiling), `keepLargest`; the PNG is saved and imported (`importAs`) or replaces an image in place (`replace`), and `box` says where it sat in the input picture.
- **`set_weights_in_area`** (core op `setWeightsInArea`, so the editor and CLI have it too): weight every vertex inside a box or polygon of the setup pose to the given bones, with a soft `blend` edge, replacing or adding to their influences.
- **`trace_mesh`** re-traces meshes in place (same image mapping) and binds them again to the same bones (or `bones`), like the editor's Re-trace outline; new `tolerance` sets how closely the outline follows the edge (the old 1%-of-the-image default flattened details such as feet).
- **`set_keys`** `replace: true` sets a whole timeline; by default keys still merge, which left stale keys behind when a motion was redone.
- **`import_audio`** reads the length of MP3 (Xing/Info, VBRI or counted frames, encoder padding left out), OGG Vorbis/Opus and FLAC files; only WAV was measured before, so other formats came in as 0 s.
- **`render_gif`** no longer drops the connection on long renders: a GIF over 4 MB is saved to disk and the result carries a contact sheet of six frames instead (a 14 MB GIF, 19 MB as base64 in one message, made the client close the connection).
- Images with big PNG metadata chunks (C2PA "caBX" content credentials from image generators) load everywhere in the MCP; they failed with "Invalid SVG image". Bundlers loading `@openbone/mcp` (Vite, Vitest) get a working GIF encoder.

### Packages
- Text no longer gets cut off when it is wider than its box: `@openbone/render-webgl` and `@openbone/engine-kit` (Pixi, Phaser, Three) measure the text and grow its texture sideways (`textOverflow` in `@openbone/runtime`). New text boxes count Japanese, Chinese, Korean and full-width characters as 1 em wide (they were sized like Latin letters, so a Japanese line got about two thirds of its width).
- npm: every `@openbone/*` package builds to JavaScript with type definitions, plus the `openbone` CLI (`npx openbone`) and `npx -y @openbone/mcp`.
- NuGet: `OpenBone.Runtime`, `OpenBone.Scripting.Jint` and `OpenBone.MonoGame`, with symbols and SourceLink.
- Unity: the package installs from git (`https://github.com/UXCentury/open-bone.git#upm`) and OpenUPM, with the DLLs built in.
- Maven Central: `io.openbone:openbone-runtime`, `openbone-scripting`, `openbone-gdx` and `openbone-android`.
- Swift: `Package.swift` moved to the repository root, so SwiftPM installs the package from the repository URL.
- Flutter: the plugin can be published to pub.dev with the C++ sources bundled.
- Godot: a ready-to-install `addons/openbone` with Windows, macOS, Linux (x86_64, arm64) and Android libraries.
- Publish workflows for each registry, run by the GitHub release (pub.dev and Swift: by the tag).

### Added
- Bounding-box queries, in the TypeScript runtime and every native runtime (C++ and its C API, C#, Java, Haxe, Swift, Dart): `skeleton.boundingBoxes()` (`instance.boundingBoxes()`) gives the world polygons of the active bounding boxes and their AABB, with `containsPoint` / `containsPointAll`, `intersectsSegment` / `intersectsSegmentAll`, `aabbIntersects` and `intersectsBounds(other)` for overlap between two skeletons, in skeleton space. The player and the engine adapters expose it with coordinate helpers (`Player.clientToSkeleton`, pixi `toSkeleton`, phaser `worldToSkeleton`, three `rayToSkeleton`, canvaskit `clientToSkeleton`).
- Bounding boxes can be weighted to bones (`autoWeights`, `setWeights`) and take deform keys, like paths.
- Path constraints: `constantSpeed` (default on, the existing arc-length placement). Off places bones at the raw bezier parameter inside each curve segment; a "Constant speed" checkbox in the path-constraint Inspector. Existing files pose exactly as before.
- Conformance: `bounds` (recorded point, segment, AABB and skeleton-overlap queries) and `paths` (constant speed on and off on uneven curves) fixtures.
- Knight example: the project owner's hand alignment (arms, forearms, shins, boots, helmet, sword; the breastplate over the front thigh and each vambrace over its upper arm; the road lowered to his feet), built into `examples/build-examples.ts` so rebuilding keeps it. The forearms reach up into the upper arms' open tubes, so there is no gap at the elbow. The far hand has its own gauntlet drawn from the inner side (thumb over the curled fingers) instead of a mirrored copy of the near one, so the two read as a left and a right hand.

### Texture packer
- New packer options in the Export dialog, `openbone export` (`--format atlas` and `--pack`) and the MCP `pack_atlas` / `export_file` tools, all through the same settings:
  - **Alias** (on): identical images, same pixels after trimming, are stored once and their regions share one rect.
  - **Ignore blank images** (on): fully transparent images take no space; their regions are marked `empty` and point at a shared 1×1 transparent block, so every runtime draws nothing for them without changes.
  - **Alpha threshold** (0–255) for whitespace stripping, polygons and the blank test.
  - Page rules: **square** pages (the packer already could; now exposed), **min width / height**, separate **max width / height** (`--max-size` still sets both), **divisible by 4**.
  - **Edge padding** and **duplicate padding** (both on, as before: edge pixels repeat into half the padding; with duplicate padding off, opaque edges repeat as colour only and fade out) and **bleed** (on unless premultiplied): transparent pixels take the nearest visible colour, alpha 0, so filtered and scaled edges get no dark fringe. Edge padding now fills the whole half of the padding (it stopped at 2 px).
  - **Several scales in one pack**: rows of scale + file suffix (`--scales 1,0.5 --suffixes ,@0.5x`, `atlas.scales` in `export_file`), one data file + page set per scale.
  - **Page format**: PNG or JPEG with a quality (JPEG pages are opaque; a warning says when the art has transparency). **Resample** for scaled packs: bilinear, bicubic (the canvas's high-quality smoothing, Skia's cubic in Node and Chrome) or nearest.
  - **Debug**: region outlines drawn on the pages.
- Atlas metadata for runtimes: `atlas.filterMin` / `filterMag` (nearest, linear, mipmap variants), `wrapX` / `wrapY` (clamp, repeat, mirroredRepeat) and `pixelFormat` (RGBA8888, RGB888, RGBA4444, RGB565, Alpha), accepted by `setAtlas` and kept in JSON and binary files. render-webgl, Pixi, Three.js and CanvasKit apply the filter and wrap to atlas pages (with generated mipmaps where asked); Phaser and Canvas 2D switch to nearest for `filterMag: nearest`. Native runtimes read and ignore the new fields.
- Editor: data exports can write the pages as separate files in a ZIP (always with several scales).

### Security
- MCP server: the editor bridge and the HTTP transport refuse browser requests from pages other than the OpenBone editor, including DNS rebinding. Before, any web page open on the same machine could connect to the bridge and read or change the open project.

### Fixed
- Viewport: a part's selection outline, its hover preview and clicking on it follow the drawn shape (a traced mesh's outline, an image's rectangle), not a click area (bounding box) on the same slot. The knight's helmet and torso showed square outlines because of their `head-hit` / `body-hit` click areas.
- Viewport picking: a click on a picture no longer grabs a bone hidden under it (one whose own parts are all drawn behind that picture, such as the knight's back forearm under his shield); the click goes to the picture. Bones with no parts (IK targets, controls) can still be grabbed anywhere.
- Adding particles, a shape, text, a hit box, a point, a mask or a path from the slot Inspector no longer replaces the image the slot shows: when the slot already shows something, the new attachment goes into a new slot on the same bone, just in front of it (one undo removes both).
- Walker example: easing "speed" now lands exactly on 0 (or 1), so after the walker stops the input settles instead of changing every frame by ever smaller amounts. Play mode shows input numbers rounded (no more 4.5e-13 shown as "4.51944") and updates one log line while a script changes the same input frame after frame.
- Flipping or rotating a bone from the right-click menu keeps its child bones where they are when Compensate is on (flipping the upper arm no longer flips the forearm and hand), and the menu says which will happen: "Transform bone (children follow)" or "(children stay)". Right-clicking a bone now also offers its part's own transforms ("Transform “walker-arm-upper”"), which flip only the image.
- Flutter example: its bundled knight is the current one (a test now fails if a sample app's copy of an example goes stale).
- Walker example: the hoodie is drawn over the jeans (its hem covers the tops of the trousers) instead of the front leg over the body, and a new upper-arm sleeve (rounded shoulder and elbow) replaces the blocky one, with the forearm moved up to close the gap at the elbow.
- Knight and walker examples: the feet no longer slide when the character stops. The background now follows the planted foot (it moves exactly as far as that foot does each frame) instead of easing at its own speed, and every animation keys the feet and other animated bones at their rest pose, so a cross-fade from walking into idle (or an attack) blends the stride out instead of snapping it at the end.
- Tail example: the wag is a smooth travelling sine wave. It had an eased key every quarter cycle, so the tail stopped dead four times a cycle and looked like it was skipping frames.
- MCP: `--project` with a file that can't be read stops with the reason instead of replacing it with an empty project, and `new_project` refuses to replace an existing file unless called with `overwrite: true`.
- CLI and MCP exports: ZIPs carry the format in their name (`hero-atlas.zip`, `hero-web.zip`, `hero-spritesheet-godot.zip`, …), so exporting several formats into one folder no longer overwrites files.
- CLI: `openbone <command> --help` prints that command's usage (it was read as a file name); the help lists `--animations` and `--steps`.
- `<openbone-player>`: setting `src` after the element is on the page loads it, and changing any attribute reloads the player; `background` accepts any CSS colour under WebGL too (short hex such as `#fff` was drawn wrong).
- Runtime: a document whose scripts would be skipped because no `scriptHost` was given prints a warning once; pass `scriptHost: null` to opt out on purpose. `scriptTimeoutMs`, which nothing read, is deprecated.
- Editor: the Preview panel runs document scripts, like the viewport.
- Runtimes: cross-fades (state-machine transitions and `AnimationState` mixes) no longer hold a value only the outgoing animation keys and snap it when the fade ends. Bone transforms, slot colour / dark colour, constraint mixes, particle rate and deform offsets that the incoming animation doesn't key now ease from the outgoing value back to the pose underneath (the setup pose on the first layer / track); attachment, draw-order, inherit and other switching keys stay as they were. Walking into idle no longer keeps the stride for the length of the fade and then jumps the feet into the stance. The rule is in `docs/runtime-spec.md` §5.1a, and every runtime (TypeScript, C++ with Swift and Flutter on top, C#, Java, Haxe) follows it; a new `mixing` conformance fixture covers it.

### Changed
- QuickJS (quickjs-ng 0.10.1) is vendored in `runtimes/cpp/third_party`, so no build downloads it.
- No fused multiply-add: a source pragma (`exact_math.h`) replaces the compiler flag where clang builds the runtime.
- The MCP server reports the real version.

## 0.2.0 (2026-11-10)

Native runtimes for C++ (Godot, Cocos2d-x, SDL2, SFML, OpenGL, Unreal), C# (Unity, MonoGame), Java (libGDX, Android), Swift, Flutter and Haxe, all checked against a shared conformance suite; sound in the engine integrations; desktop installers for Windows, macOS and Linux; WebM video export; and the rest of the rigging tools.

### Native runtimes

- **GLFW / OpenGL 3.3 sample** (`runtimes/cpp/engines/glfw`): the WebGL2 renderer's shader and blending in plain OpenGL (two-colour tint, premultiplied pages, all blend modes, stencil clipping), mouse input, and a hidden-window `--out frame.png` mode.
- **Sound in more runtimes**: the Swift `OpenBoneView` / `OpenBonePlayer` (new `OpenBoneAudio`, AVFoundation; `OpenBoneDocument` gains `audioAssets`, `audioBuses`, `audioMaster`), the libGDX module (`OpenBoneAudio`), the Android `OpenBoneView` (SoundPool / MediaPlayer, `SoundSource`) and the SDL2 and SFML samples play the document's sounds (on by default, `isAudioEnabled` / `--mute` to opt out; audio callbacks still get every command), on shared, unit-tested gain / voice / fade logic (`OpenBoneAudioMixer`, Java `AudioMixer`, `engines/common/openbone_audio.hpp`). Unreal still only emits audio commands.
- **MonoGame integration** (`runtimes/csharp/monogame`): `OpenBone.MonoGame` for MonoGame 3.8 DesktopGL — `OpenBoneRenderer` (`DrawUserIndexedPrimitives`, premultiplied blend modes, stencil clipping, two-colour tint through a GLSL effect built in code with a `BasicEffect` fallback, optional SpriteFont text), `OpenBoneMonoGame` (load, animations or state machine, mouse / touch → listeners, events) and `OpenBoneSoundPlayer` (`SoundEffectInstance` with bus × master volume, log2 pitch, loops and fades), a DesktopGL knight sample and window-less tests (also in CI).
- **Haxe runtime** (`runtimes/haxe`): a pure Haxe 4.3 port of the runtime with no dependencies (`.obone`/`.obonb` loading, skins and skin bones, every constraint in custom order, sliders, physics, particles, sequences, packed/trimmed/polygon atlases, text templates, the draw list, state machines with listeners and bindings, events, audio commands) and JS number semantics on every target. All 82 conformance cases pass on the JS target (scripts run on its JavaScript engine through `JsScriptHost`); on eval and Python the 6 scripted state-machine cases are skipped and the other 76 pass.
- The Flutter plugin moved from `runtimes/dart` to `runtimes/flutter/openbone`: Flutter 3.47's Swift Package Manager support fails when a plugin's folder name differs from its package name ([flutter#186881](https://github.com/flutter/flutter/issues/186881)).
- Java runtime on **Gradle 9.9** and Android Gradle Plugin 9.5 (Kotlin 2.4 through the Kotlin Android plugin), without Gradle 10 deprecations.
- **Swift Package Manager** for the Flutter plugin on iOS and macOS (`runtimes/flutter/openbone/darwin/openbone/Package.swift`, with iOS and macOS sharing one `darwin/` folder and podspec), so Flutter no longer warns that `openbone` lacks SPM support; the podspecs stay for CocoaPods.
- **Sound in the native engine integrations**: the Flutter `OpenBoneWidget` (new `OpenBoneAudio`, flutter_soloud; the plugin now needs Flutter 3.41+) and the Cocos2d-x `OpenBoneNode` (`cocos2d::AudioEngine`) play the document's sounds, like the Godot `OpenBoneSprite`. The C API gains `ob_document_audio_asset`, `ob_document_audio_bus` and `ob_document_audio_master`, and the Dart `OpenBoneDocument` exposes `audioAssets`, `audioBuses` and `audioMaster`. The Flutter example bundles its sounds.
- **C++ runtime** (`runtimes/cpp`): a native C++17 port of the runtime with no engine dependencies — `.obone`/`.obonb` loading, skins and skin bones, every attachment, animation mixing, IK/transform/path/physics in constraint order, sliders, particles, text templates, the draw list (clipping, sequences, packed/trimmed/polygon atlases, two-colour tint), state machines with listeners and bindings, events, audio commands, and scripts in embedded QuickJS. Passes all conformance cases (CTest). A stable C API (`openbone.h`, `libopenbone`) for FFI, a Godot 4 GDExtension (`OpenBoneSprite`, checked in headless Godot), SDL2 and SFML sample renderers, an Unreal Engine 5 plugin (as source) and a Cocos2d-x 4.0 node (built and run on Linux; it now binds its textures through the program state).
- **C# runtime** (`runtimes/csharp`): `OpenBone.Runtime` for .NET Standard 2.1 / .NET 8, a native port of the runtime (`.obone` and `.obonb` loading, skins and skin bones, every attachment, mixing, constraints in custom order, sliders, physics, particles, text templates, the draw list, state machines with listeners and bindings, events and audio commands) that passes every case of the conformance suite (`dotnet test`). Scripts run in Jint (`OpenBone.Scripting.Jint`) with the same `ob` API and limits as the QuickJS host.
- **Unity package** (`runtimes/csharp/unity/com.openbone.runtime`): ScriptedImporter for `.obone` / `.obonb`, OpenBone Animation and OpenBone State Machine components (UnityEvents, EventSystem or mouse pointer input), a mesh generator with blend modes, stencil clipping, two-colour tint and premultiplied pages (`OpenBone/Skeleton` shader), and an AudioSource bridge. Built with `runtimes/csharp/unity/build-package.py`; tested in Unity 6 (6000.6.8f1) with every example; it now declares its `com.unity.ugui` dependency, imports art and sounds in any import order, clamps texture edges, and has `StageBounds` for framing a camera on the document's stage.
- **Java runtime** (`runtimes/java`): a Java 11 port of the runtime with no dependencies (`.obone`/`.obonb` loading, skins and skin bones, every constraint in custom order, sliders, physics, particles, sequences, packed atlases, text templates, draw list, state machines, bindings, events, audio commands), state machine scripts in QuickJS (`openbone-scripting`), a libGDX renderer with an LWJGL3 sample (`openbone-gdx`), and a Kotlin Android library with `OpenBoneView` (`openbone-android`). JUnit runs all 82 conformance cases on the JVM; an instrumented test runs them on Android.
- **Swift runtime** (`runtimes/swift`): a SwiftPM package that compiles the C++ runtime from source and wraps its C API — `OpenBoneDocument` / `OpenBoneInstance` (`.obone`/`.obonb`, skins, animation tracks, state-machine inputs, triggers and pointer, event / audio / state / log callbacks, bones, slots, zero-copy or copied draw list), ARC-owned handles. `OpenBoneView` (Metal, UIKit and AppKit) and SwiftUI `OpenBonePlayer` draw it with blend modes, stencil clipping, two-colour tint, premultiplied pages, particles and CoreText text, and send touches / the mouse to listeners; plus a SwiftUI sample. `swift test` runs all 82 conformance cases (checked on Linux; the views have not yet been run on Apple hardware). The C API gains `ob_instance_slot_count` / `ob_instance_slot` / `ob_instance_find_slot`.
- **Flutter / Dart runtime** (`runtimes/flutter/openbone`): the `openbone` Flutter FFI plugin wraps the C++ runtime's C API with `dart:ffi` (ffigen bindings) and builds `libopenbone` for Android, Linux and Windows (CMake) and iOS/macOS (CocoaPods). Pure-Dart `OpenBoneDocument` / `OpenBoneInstance` (skins, tracks, state machine inputs, triggers and pointer, event / audio-command / state streams, draw list; native memory freed by `dispose` or finalizers) and `OpenBoneWidget` + `OpenBoneController` (Ticker-driven, `Canvas.drawVertices` with blend modes, clipping, two-colour tint and premultiplied pages, gestures → listeners). `flutter test` runs all 82 conformance cases; the example runs on Linux desktop and an Android emulator (iOS, macOS and Windows not built yet). C API additions: slot accessors (`ob_instance_slot_count` / `ob_instance_slot` / `ob_instance_find_slot`, shared with the Swift package) and `ob_particle_dot_alpha`; CMake options `OPENBONE_BUILD_STATIC`, `OPENBONE_INSTALL`.

### Editor and rigging

- Dopesheet: multi-key selection (Shift/Ctrl-click, Shift-drag box, Ctrl/⌘+A), drag and arrow-key nudge of the selection, copy / cut / paste at the playhead (across animations), scale in time, curve and delete for all selected keys. New ops `transformKeys`, `pasteKeys`, `deleteKeys` (also MCP tools).
- Compensate (`J`, toolbar ⇲ Comp): transform a bone while its child bones keep their place.
- Linked meshes (`addLinkedMesh`): share another mesh's geometry and weights with a different image, optionally following its deform keys.
- Runtime fixes ahead of the native ports: full-weight rotation keys set the keyed value; draw-order keys keep unlisted slots in place; blend states report their stronger animation's progress (exit times, on complete); transitions to deleted states are skipped; constraint results written to world transforms survive later constraints (`syncApplied`); physics stretch uses the world rest length; additive sliders mix their colour and constraint keys; fully transparent shapes aren't drawn; no NaN from text-driven bindings or short deform keys.
- Skin bones and skin constraints: `SkinData.bones` / `constraints`; anything a skin lists is active only while a skin listing it is set (inactive bones and their children are not posed or drawn, inactive constraints are skipped). Ops `addToSkin`, `removeFromSkin`; Inspector "Only in skins" on bones and constraints.
- Inherit timeline: `{target: "bone", property: "inherit"}` with stepped `normal | onlyTranslation | noRotation | noScale` keys; keyable from the Inspector's Inherit field in Animate mode.
- Constraint order: optional `order` on every constraint, applied as one sorted list (default unchanged: IK, transform, path, physics). Op `setConstraintOrder`; Inspector "Constraint order" list with ↑↓.
- Reference scale: `skeleton.referenceScale` (default 100). Physics gravity and wind and IK softness scale with the skeleton's size relative to it, so a rescaled rig behaves the same. Document inspector "Ref. scale".
- Two-colour tint: a keyable `dark` slot colour, drawn by every renderer and runtime: Canvas2D, WebGL2, PixiJS (two-colour mesh shader), Phaser (a two-colour pipeline), Three.js (a `DARK` material variant) and CanvasKit (a colour-matrix filter per run of equally tinted items). Engine-kit batches carry a per-vertex `dark` channel only when a slot in them uses one, so documents without it draw exactly as before.
- Folders for slots, skins, animations, events, constraints and state machines (optional `folder` path; ops `setFolder`, `renameFolder`): grouped, collapsible lists with drag into folders, new / rename / delete folder. New Events list in the left panel.
- Import data (☰ Menu → Import from project…, op `importData`): copy animations and skins from another project by bone/slot name, with the images, sounds and events they use, or bring in its whole skeleton under a new root bone; conflicts rename, replace or skip.
- Weight tools: lock bones while painting (locked weights stay, the others renormalise; also Smooth / Auto / Prune / Direct), and `swapWeights` (Weights panel → Swap…) to trade two bones' weights on a mesh or its selected vertices.

### Export and art pipeline

- **Desktop installers**: the Desktop installers workflow builds the Tauri app for Windows (`.msi`, NSIS `.exe`), macOS (universal `.dmg`) and Linux (`.deb`, `.rpm`, `.AppImage`) and attaches them to a draft GitHub Release for each `v*` tag (or keeps them as artifacts on a manual run). Optional macOS signing and notarization through repository secrets; installer metadata (publisher, category, descriptions, licence) in the Tauri config. See `docs/releasing.md`.
- **WebM video export**: VP9 (VP8 as fallback) with Opus sound through WebCodecs and `webm-muxer` (MIT); with a transparent background the video keeps its alpha channel where the browser's encoder supports it (Chrome, Edge), otherwise the background is filled with the document's colour and the dialog says so.
- Texture atlas: **premultiplied alpha** (pages stored as rgb × a, recorded as `atlas.premultipliedAlpha`; render-webgl, Pixi, Three.js, CanvasKit and Phaser upload them as they are with the matching blend, Canvas2D converts them back), **whitespace stripping** (each image packed by its visible bounds; meshes keep what their uvs cover, particle images stay whole) and **polygon packing** (region attachments draw a tight convex outline, `region.polygon`, instead of the full quad). In the Export dialog's Texture atlas settings, `pack_atlas` / `export_file` and the `setAtlas` op. One packing path (`buildAtlas` in render-canvas) for the editor, MCP server and CLI.
- **Live art reloading**: ☰ Menu → *Watch art for changes* watches the folders the project's images and sounds come from (desktop, via tauri-plugin-fs), or a folder picked with *Watch folder…* (web: File System Access API, checked while the editor tab is in front). Changed files replace the art in place, sizes included (region attachments scale with their image), with a toast and no undo steps. New op `updateImage`; `DocumentStore.applyQuiet` applies an op without an undo step.
- **CLI batch export**: `openbone export <files or globs> --format json|obonb|atlas|png|jpeg|gif|apng|psd|avi|mov|spritesheet|web --out <dir>` with `--animation`, `--skin`, `--scale`, `--fps` and the atlas options. It runs the same `exportFile` code as the MCP `export_file` tool. New `atlas` format: runtime JSON plus its atlas pages as PNG files in a ZIP.
- Photoshop (`.psd`) import: layers become slots and regions in place; groups can become bones.

### Tooling, CI and docs

- **CI** (`.github/workflows`): GitHub Actions run the web tests and build, and every native runtime against the conformance suite when its files change — C++ on Linux, macOS and Windows plus Godot (headless), SDL2 and SFML; C# and the Unity compile check; Java, libGDX and the Android library; Swift on Linux and macOS plus an iOS build; Flutter tests on Linux and macOS and the example built for Linux, Android, macOS, iOS and Windows.
- About dialog (☰ Menu → About OpenBone): version, build, credits for the open-source tools OpenBone is built with.
- `pnpm version:set` / `pnpm version:check` keep every package, the Tauri app and the desktop crate on one version.
- Conformance suite (`conformance/`, `pnpm conformance`): reference poses, draw lists, events, audio and state-machine traces from the TypeScript runtime for every example plus focused rigs and packed atlases, checked by a drift test; `docs/runtime-spec.md` specifies the evaluation rules for ports to other languages.

## 0.1.0

First public version.

- **Rigging:** bones with inherit modes, slots, skins, region / mesh / weighted mesh / shape / text / sequence / particle / clipping / path / bounding box / point attachments, IK (1- and 2-bone, softness, stretch, compress), transform, path and physics constraints, sliders, texture atlas packing.
- **Animation:** dopesheet and curve graph, auto-key, onion skin, events, audio keys, lip sync, deform keys.
- **Interactivity:** state machines (inputs, blend states, transitions, pointer listeners), data bindings, staged flows, QuickJS-sandboxed scripts.
- **Audio:** sounds, buses and mixing, played by animations, events, states and listeners.
- **Editor:** web and desktop (Tauri 2), docking panels, Play mode, rebindable shortcuts (Windows / Linux and macOS), undo history that survives a reload, confirmations before destructive actions, examples gallery.
- **Export:** `.obone` / JSON / binary data, PNG, JPEG, GIF, APNG, PSD, AVI / MOV (with sound), MP4, web player, sprite sheets and engine packs (Unity, Godot, Flutter, Android, iOS).
- **Runtimes:** TypeScript runtime with Canvas2D and WebGL2 renderers, `<openbone-player>`, PixiJS, Phaser 3, Three.js and CanvasKit adapters.
- **MCP server** with tools for everything the editor does, a live bridge to the open editor, and a CLI.
