# OpenBone for Haxe

A native Haxe port of the TypeScript runtime (`packages/runtime`), in pure Haxe with no dependencies (no haxelibs). It
loads `.obone` and `.obonb` files and implements everything in [docs/runtime-spec.md](../../docs/runtime-spec.md):
skeletons, skins and skin bones, every attachment type, animation mixing, IK / transform / path / physics constraints
in custom order, sliders, sprite sequences, packed / trimmed / rotated / polygon atlases, particles (same mulberry32
RNG), text templates, the draw list (clipping, two-colour tint), state machines with listeners and input bindings,
events and audio commands. It does no rendering: draw the `DrawItem`s with your engine (Heaps, OpenFL, Kha, Ceramic…).

## Status

| Target | Command | Conformance (218 cases in 33 files, 55 of them `restore`) |
|---|---|---|
| JS (node) | `haxe test-js.hxml` | **218/218** (scripts run on node's JavaScript engine) |
| eval (interpreter) | `haxe test.hxml` | **204/218**, 14 scripted cases skipped |
| Python 3 | `haxe test-python.hxml` | **204/218**, 14 scripted cases skipped |

Each command also runs the unit tests (`test/UnitTest.hx`: JS number strings, `toFixed` ties, `Math.fround`,
templates, mulberry32, FNV-1a, earcut, `.obonb` decoding against the TypeScript decoder's output, document fonts,
playback state save / restore / clone, atlas per skin, draw order folders, bounding circles, nested skeletons, the
version check). Checked with Haxe
4.3.7, node 20 and Python 3.12. Other targets (HashLink, C++, JVM, C#…) should work, since the runtime uses only the
standard library, but have not been run.

**Skipped: state machine scripts outside JS.** Scripts are JavaScript (docs/runtime-spec.md §11) and Haxe has no
JavaScript engine of its own. On the JS target `openbone.JsScriptHost` runs them on the engine the program runs on;
elsewhere pass no host and scripts are ignored, like the other runtimes do without one. The conformance runner then
skips the cases whose state machine uses scripts and lists them (they would fail, because the scripts move bones or
set inputs): `atlas-knight`, `atlas-polygons` and `example-knight` (parallax scrolling), `atlas-walker` and
`example-walker` (speed easing and scrolling), `interactive` (a click counter), each with its `restore` case. Every
other case passes. To run scripts on another target, implement `openbone.ScriptHost` for an engine you embed (QuickJS
through hxcpp externs, for example); `ScriptPrelude.PRELUDE` is the `ob` object every host evaluates before the script.

`JsScriptHost` evaluates scripts with `new Function` in the page or process: no sandbox, memory cap or per-call time
limit (the reference QuickJS host has all three). Only run documents you trust with it.

## Build and test

Install Haxe 4.3 or newer ([haxe.org/download](https://haxe.org/download)); the JS run needs node, the Python run
python3. From this folder:

```bash
haxe test.hxml          # eval: unit tests + conformance
haxe test-js.hxml       # compile to bin/*.cjs and run on node
haxe test-python.hxml   # compile to bin/*.py and run on python3
```

Runner options: `--only <expected file name>`, `--verbose` (one line per case), `--repo <path>` (default `../..`; or
set `OPENBONE_REPO`). For example `haxe -cp src -cp test --run Conformance --only interactive --verbose` on eval, or
`node bin/conformance.cjs --only example-knight` after `haxe test-js.hxml`.

## Haxe

Add `runtimes/haxe/src` to your class path (`-cp`).

```haxe
import openbone.OpenBoneInstance;
import openbone.DrawItem;
import openbone.data.DocumentLoader;

class Main {
	static function main() {
		var doc = DocumentLoader.load(sys.io.File.getBytes("knight.obone")); // .obone or .obonb bytes
		var inst = new OpenBoneInstance(doc); // or new OpenBoneInstance(doc, new openbone.JsScriptHost()) on JS
		inst.addListener(new MyListener()); // extends InstanceListener: event(e), stateChange(layer, from, to), audio(cmd)

		var sm = inst.useStateMachine("knight"); // or inst.play("walk", true)
		sm.setInput("walk", true);
		sm.fire("attack");
		inst.pointer("down", x, y); // skeleton space, y up; inst.artboardToSkeleton(px, py) converts artboard pixels

		inst.advance(1 / 60);
		for (it in inst.drawList()) {
			// it.vertices, it.uvs, it.indices, it.color, it.dark, it.blend, it.texture.id, it.clip, it.colors, it.text…
		}
	}
}
```

`inst.skeleton` gives bones (`world` matrices), slots, `setSkin`, `findBone`, `hitTest`, particle controls and
`setText`. `inst.animationState` queues and mixes animations on tracks (`setAnimation`, `addAnimation`); a fade
eases with an optional `Curve` (`setAnimationData(track, anim, loop, mix, Curve.makeBezier(0.42, 0, 0.58, 1))`,
default `defaultMixCurve`, linear), state-machine transitions with their `curve`, and interrupting a fade keeps the
older one fading out underneath instead of popping. Additive tracks (spec §6): set `additive = true` on the `TrackEntry`
`setAnimation(track, anim, loop, ?mix, ?curve)` returns and the track adds its bones' change from the setup pose (times
its `alpha`) on top of the tracks below instead of replacing their pose; its other keys blend in by `alpha`. Skin sets
(spec §8.1): `skeleton.setSkin("outfit")` takes a set's name or id like a skin's and shows its skins together (a later
skin's attachment wins on the same slot and name); `doc.findSkin(ref)` gives the combined skin. Draw item
vertices are skeleton space (y up); uvs are in the item's texture (an image, or an atlas page when packed), v down.

Playback state (docs/runtime-spec.md §13): `inst.saveState()` returns the snapshot as a `JObject` (`saveStateJson()`
as text; plain JSON, the same in every runtime), `inst.restoreState(state)` takes either and poses the skeleton from it,
and `inst.clone()` is a second instance at the same point; `skeleton`, `animationState` and `stateMachine` have their own
`saveState` / `restoreState`. Atlas per skin: `page.skin` (null = shared), `doc.atlas.perSkin`, and
`doc.atlasPagesForSkins(["red"])` gives the pages a game needs for those skins (ids or names).

Nested skeletons (docs/runtime-spec.md §7.6): `doc.skeleton.nested` lists them; each plays its animation on its own
clock and is shown while its host slot has an attachment (hidden, its bones are inactive and its constraints skipped).
`inst.skeleton.setNestedAnimation(name, animation, restart = true)` (nested name or id; animation by id, full name or
without the `nested/` prefix, or null for the setup pose), `getNestedTime(name)` and `setNestedTime(name, t)`; the
clocks and changed animations are part of the playback state. Draw order folders (`drawOrder` timelines with `slots`)
reorder only their slots, after the skeleton-wide draw order (`Animations.applyFolderOrder`).

Version check: the loader reads `version` 1 and 2 and refuses a file whose `requires` names a feature not in
`DocumentLoader.KNOWN_FEATURES` ("This OpenBone runtime is too old for this file: it uses X. Update the OpenBone
runtime."), JSON and binary alike; `doc.requires` keeps the list.

Bounding boxes (see docs/runtime-spec.md §8.10): `inst.skeleton.boundingBoxes()` returns an
`openbone.SkeletonBounds` snapshot of the current pose: `boxes` (`BoundingBoxPolygon`: `slot`, `attachment` name, world
`vertices`, own `minX`..`maxY`, and `circle = [cx, cy, r]` with empty `vertices` for a bounding circle) for every active slot in draw order whose current attachment is a bounding box, and the
overall `minX`, `minY`, `maxX`, `maxY` (all 0 with no box). Queries: `aabbContainsPoint(x, y)`,
`aabbIntersects(minX, minY, maxX, maxY)`, `containsPoint(x, y)` / `containsPointAll`, `intersectsSegment(x1, y1, x2, y2)`
/ `intersectsSegmentAll` (first match or every match, in draw order) and `intersectsBounds(other)` (the first overlapping
`[mine, theirs]` pair with another skeleton's bounds, or null). Call `update(skeleton)` on it, or take a new one, after
the pose changes. Bounding boxes may be weighted and deformed like meshes and paths. `skeleton.boundingCircle(slot, att)`
gives a circle's world centre and radius (scaled by √|det| of the bone), `boundingOutline` its 32-point outline;
listeners test circles exactly.

Path constraints honour `constantSpeed` (default true: arc-length placement). With `constantSpeed: false` the segment
is still found by arc length but the point inside it is at the raw bezier parameter, so bones bunch up where the handles
are short.

Fonts: `doc.fonts` lists the fonts the document carries (`FontAsset`: `id`, `name`, `family`, `src` as a `data:` URL
or a path relative to the document, `weight` 100..900, `style` `"normal"` / `"italic"`). For each family in a text's
`font` list, `doc.findFont(family, weight)` gives the document's font of that family (any case) whose weight is closest
to the text's; when it returns null, look the family up among installed fonts. Loading the font files is up to your
renderer.

Audio: the runtime never plays sound. It emits `AudioCommand`s (`play` with sound, asset, bus, volume, rate, loop,
fade-in; `stop` with a fade; `fade`; `mix` with `bus` (null = the master) and `muted`, from a `setMute` listener
action); feed them to your audio API and apply `doc.audio` bus and master volumes, with `mix` mutes on top
(`inst.stateMachine.audio.isMuted(bus)` gives the current state).

## Porting notes

- `openbone.JsNum` gives every target JavaScript's number behaviour: `String(n)`, `toFixed` (exact, ties up),
  `toPrecision`, `Number(string)` and `Math.fround`. The JS target uses the engine's own functions; the others compute
  them exactly from the double's binary value, so text templates and float32 rounding match byte for byte.
- `openbone.Json` keeps object keys in file order on every target (hit-test fallback and attachment order depend on
  it); `haxe.Json`'s field order varies by target.
- Integer maths for the RNG and hash goes through `haxe.Int32`, so it wraps mod 2³² on JS too.
- Sorts that must be stable use `haxe.ds.ArraySort`.
- `Earcut` is a port of mapbox earcut 3.2.4 (ISC); the suite compares triangle indices exactly.

## Layout

| Path | What it is |
|---|---|
| `src/openbone/data` | Document model (`Model.hx`) and `DocumentLoader` (JSON and binary) |
| `src/openbone` | `OpenBoneInstance`, `Skeleton`, `SkeletonBounds`, `AnimationState`, `StateMachineInstance`, `AudioDirector`, `ParticleEmitter`, `DrawItem`, maths, templates, earcut, `JsScriptHost` |
| `test/Conformance.hx` | Conformance runner (same checks and tolerances as the Java, C# and C++ runners) |
| `test/UnitTest.hx`, `test/data` | Porting-trap unit tests and their `.obonb` fixtures |
