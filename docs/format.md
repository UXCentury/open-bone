# File format (`.obone` / `.obonb`, version 1 and 2)

← [Docs](README.md)

An `.obone` file is a UTF-8 JSON document; `.obonb` is the same document in a compact binary encoding. The TypeScript
source of truth is [`packages/core/src/types.ts`](../packages/core/src/types.ts). How a runtime evaluates a document is
in the [runtime specification](runtime-spec.md).

- [The document at a glance](#the-document-at-a-glance)
- [Skeleton](#skeleton): [bones and slots](#bones-and-slots), [skins](#skins), [constraints](#constraints),
  [constraint order](#constraint-order), [reference scale](#reference-scale), [sliders](#sliders), [nested skeletons](#nested-skeletons)
- [Attachments](#attachments): [text](#text), [sequences](#sequences), [particles](#particles)
- [Animations and timelines](#animations-and-timelines)
- [State machines](#state-machines)
- [Audio](#audio)
- [Images and the texture atlas](#images-and-the-texture-atlas)
- [Binary documents (`.obonb`)](#binary-documents-obonb)

## The document at a glance

```jsonc
{
  "format": "openbone", "version": 1, "name": "Walker",
  "width": 800, "height": 600, "originX": 400, "originY": 500, "background": "#eef2f7", "fps": 30,
  "textureFilter?": "linear" | "nearest",
  "images":   [{ "id": "img_…", "name": "cape", "src": "assets/cape.png", "width": 120, "height": 60 }],
  "fonts?":   [{ "id": "fnt_…", "name": "NotoSerifJP-Regular", "family": "Noto Serif JP", "src": "assets/fonts/NotoSerifJP-Regular.otf",
                 "weight?": 400, "style?": "normal" | "italic" }],
  "atlas?":   { "pages": [{ "id", "name", "src", "width", "height", "skin?" }],
                "regions": [{ "image", "page", "x", "y", "width", "height", "offsetX", "offsetY", "originalWidth", "originalHeight" }],
                "white?": { "page", "x", "y", "width", "height" }, "padding" },
  "skeleton": {
    "bones":  [{ "id", "name", "parent", "length", "x", "y", "rotation", "scaleX", "scaleY", "shearX", "shearY", "inherit" }],
    "slots":  [{ "id", "name", "bone", "color", "attachment", "blend" }],          // array order = draw order
    "skins":  [{ "id", "name", "attachments": { "<slotId>": { "<name>": Attachment } }, "bones?": [boneId], "constraints?": [constraintId] }],
    "skinSets?": [{ "id", "name", "skins": [skinId] }],                            // skins shown together
    // Solved in one list each frame, sorted by "order?" (default: ik, transform, path, physics, each in array order).
    "ik":        [{ "id", "name", "order?", "bones": [parent, child], "target", "mix", "bendPositive", "softness", "stretch", "compress", "uniform"? }],
    "transform": [{ "id", "name", "bones", "target", "mixRotate", "mixTranslate", "mixScale", "mixShear",
                    "offsetRotation", "offsetX", "offsetY", "offsetScaleX", "offsetScaleY", "offsetShear", "local", "relative" }],
    "path":      [{ "id", "name", "bones", "target": slotId, "positionMode", "spacingMode", "rotateMode",
                    "offsetRotation", "position", "spacing", "mixRotate", "mixX", "mixY" }],
    "physics":   [{ "id", "name", "bone", "x", "y", "rotate", "scaleX", "inertia", "strength", "damping", "mass", "gravity", "wind", "mix", "fps" }],
    // transform, path and physics constraints take "order?" too.
    "referenceScale?": 100
  },
  "events":     [{ "id", "name", "int", "float", "string", "audio?", "volume?" }],   // audio: sound id played when it fires
  "animations": [{ "id", "name", "duration", "timelines": [Timeline], "events": [{ "time", "event", "int?", "float?", "string?" }],
                   "audio?": [{ "time", "sound", "volume?", "rate?", "loop?" }] }],
  "audio?": { "master", "muted", "assets": [{ "id", "name", "src", "duration" }], "buses": [{ "id", "name", "volume", "muted" }],
              "sounds": [{ "id", "name", "asset", "bus", "volume", "rate", "loop", "fadeIn", "fadeOut" }] },
  "stateMachines": [{ "id", "name", "inputs": [{ "id", "name", "type": "bool"|"number"|"string"|"trigger", "default" }],
                     "bindings": [{ "id", "input", "target", "object", "property", "inMin", "inMax", "outMin", "outMax" }],
                     "layers": [{ "states": [{ "…", "onComplete?": stateId }], "transitions", "entry", "blend?" }], "listeners", "scripts" }],
  "scripts": [{ "id", "name", "code" }]
}
```

Fields marked `?` are optional. Coordinates in skeleton space are y-up, angles in degrees counter-clockwise; the
artboard (`width × height`) is y-down pixels with the skeleton origin at `originX, originY`.
`textureFilter` is how images are sampled when drawn scaled: `"linear"` (the default, smooth) or `"nearest"`
(hard pixel edges, for pixel art). It covers every image and every atlas page whose atlas sets no `filterMin` /
`filterMag` of its own.

### Version and requirements

`version` is 1, or 2 when the document uses a feature that runtimes released before it would draw wrongly. A version 2
document lists those features in `requires`: `inverseClipping`, `vertexColors`, `skinKeys`, `attachmentFades`,
`drawOrderFolders`, `boundingCircles`, `nestedSkeletons`, `skinSets` (a skin key that switches to a skin set), `outlines`, `delayedTimelines`,
`stretchInherit` (the `noRotationStretch` inherit mode), `influenceDeforms` (deform keys with `layout: "influences"`). The editor, CLI and MCP server work both out when they write
a file. A runtime refuses a file whose `requires` names a feature it doesn't know, with an error that names it, rather
than drawing part of it; runtimes from before version 2 refuse any version 2 file.

## Skeleton

### Bones and slots

Bones form a tree through `parent`. `inherit` is `"normal"`, `"onlyTranslation"`, `"noRotation"`, `"noRotationStretch"` or
`"noScale"`. Both `noRotation` modes ignore the parent's rotation and mirroring: `noRotation` applies the parent's scale
along the bone's own axes, `noRotationStretch` keeps the stretch in the directions it shows in the world. Slots
attach to a bone; the `slots` array order is the draw order, and `blend` is `normal`, `additive`, `multiply` or
`screen`.

### Skins

A skin maps `slotId → attachment name → attachment`. Its optional `bones` and `constraints` list ids that exist only in
skins that list them:

- A bone or constraint listed in *any* skin is active only while a skin listing it is set (`Skeleton.setSkin`).
- A bone is active when no skin lists it or the current skin does, **and** its parent is active, so every bone below an
  inactive bone is inactive too.
- Inactive bones are not posed (their world transform is not updated); their slots are not drawn or hit-tested and their
  particle emitters do not step.
- A constraint is skipped when some skin lists it and the current skin does not, or when any of its bones, its target
  bone, its path slot's bone or its physics bone is inactive.
- The default (first) skin cannot list bones or constraints.

**Skin sets** (`skeleton.skinSets`, optional): named groups of skins shown together, such as a hat skin with a coat
skin. A game sets one by name like a skin, and a skin key can switch to one (its value is the set's id). A set shows the
attachments of all its `skins` (a later skin wins where two have an attachment of the same slot and name) over the
default skin, and the skin bones and skin constraints of every skin in it are active. Skin and skin set names are
unique together; the default skin can't be in a set. Deleting a skin drops it from sets, and a set left empty is deleted.

### Constraints

| Constraint | Fields worth knowing |
|---|---|
| **IK** | `softness` (2-bone) eases the chain toward straight over that distance before full reach; `stretch` scales the bones to reach a far target; `compress` (1-bone) shortens the bone for a near one; `uniform` makes stretch/compress scale both axes; `volume` (optional) keeps volume instead: the width scales by 1 / the length factor, for squash and stretch (ignored with `uniform`) |
| **Transform** | World mode blends world matrices; `local` blends the bones' local values instead. `relative` adds the target's change since its setup pose (plus offsets) rather than copying its absolute value. `mixShear` blends the angle between the bone's axes. With `map` the constraint maps properties instead of copying them ([below](#transform-property-mapping)) |
| **Path** | Places `bones` along the path attachment shown by the `target` slot. `positionMode`: `fixed` (distance) or `percent` (0..1 of the length). `spacingMode`: `length` (bone length + spacing), `fixed`, `percent` or `proportional` (spacing × length shared by bone length). `rotateMode`: `tangent`, `chain` (aim at the next placed point) or `chainScale` (also stretch to reach it). Distances are arc lengths; open paths extend straight past their ends, closed paths wrap |
| **Physics** | Two spring particles (bone origin and tip) lag behind the animated pose. `x`, `y`, `rotate`, `scaleX` (0..1) choose which channels move the bone; `inertia` is how much of the bone's own motion is resisted; `strength`/`mass` set the spring; `damping` is velocity decay per second; `gravity`/`wind` are constant accelerations. Simulated at `fps` fixed steps per second, so the same frame times always give the same result. `volume` (optional) keeps volume when `scaleX` stretches the bone (width × 1 / stretch) |

### Transform property mapping

`map` (optional, on a transform constraint): `[{ from, to, scale, offset, min?, max? }]`, where `from` and `to` are
`rotation`, `x`, `y`, `scaleX`, `scaleY` or `shearY` (angles in degrees). When the list is non-empty the constraint
stops copying the target and instead writes, for each mapping, `offset + target[from] × scale`, clamped to
`min`..`max` when set, into each constrained bone's `to`. Mappings with the same `to` add up, so two sources can drive
one property. Any combination is allowed: the target's x can turn the bones, its rotation can scale them.

| Setting | Effect with `map` |
|---|---|
| `local` | Write the bones' local (parent-space) values; off: their world transform |
| `localSource` (optional) | Read the target's local values; off: its world values. Unset: the same as `local` |
| `relative` | Read the target's change from its setup pose (for scales: ratio − 1) and add the result to the bones (scales multiply by `1 + value`), instead of moving them toward it |
| `mixRotate` … `mixShear` | Still the blend of each written property: rotation uses `mixRotate`, x/y `mixTranslate`, scaleX/scaleY `mixScale`, shearY `mixShear` (all times the keyable `mix`) |
| `offset*` fields | Unused (each mapping has its own `offset`) |

Example, a dial that turns as a slider bone moves right, never past ±90°:

```json
"map": [{ "from": "x", "to": "rotation", "scale": 1.5, "offset": 0, "min": -90, "max": 90 }]
```

The exact rules are in [runtime-spec.md §7.2](runtime-spec.md#72-transform-applytransform).

### Constraint order

Every constraint may have a number `order`. Each frame, after the bones' world transforms, all constraints are applied
in one list sorted by a key: `order` when set, otherwise the constraint's index in the default list (all `ik`, then
`transform`, `path`, `physics`, each in array order). Equal keys keep the default list order, so with no `order`
anywhere this is exactly the default order. The `setConstraintOrder` op writes `order` 0..n-1 on every constraint (an
empty list removes them all); constraints added afterwards get the next number.

When importing skeleton JSON in the 3.8–4.2 layout, the importer writes `order: 0` for any constraint that omits
the field. This preserves the source order across constraint kinds.

### Reference scale

`skeleton.referenceScale` (default 100) is the size, in percent, the rig's physics and IK values were made for:

| Value | Multiplied by |
|---|---|
| physics `wind` | `referenceScale / 100 × skeleton scaleX` |
| physics `gravity` | `referenceScale / 100 × skeleton scaleY` (signed: a flipped skeleton keeps gravity pointing down the skeleton) |
| IK `softness` | `referenceScale / 100 × |skeleton scaleX|` |

The skeleton scale is its placement scale (`Skeleton.scaleX/scaleY`), not bone scales. A tool that exports a rig at
another size (bone positions and lengths × k) should multiply `referenceScale` by k too, so the rig behaves the same.

### Sliders

`skeleton.poses` (optional): the pose library, `[{ id, name, folder?, bones: { boneId: { rotation?, x?, y?, scaleX?,
scaleY?, shearX?, shearY? } } }]`, saved bone poses the editor and tools apply again. Runtimes ignore them.

`skeleton.sliders` (optional): `[{ id, name, animation, bone?, property?, input?, from, to, timeFrom?, timeTo?, mix, loop, additive }]`.

A driver (a bone's local `property`, default rotation, or a number `input` id) scrubs `animation`: the driver's
`from`..`to` maps to `timeFrom`..`timeTo` seconds (default 0..the animation's length), clamped or wrapped (`loop`).
The pose is blended in by `mix`, or with `additive` the animation's change from the setup pose is added on top.
Sliders apply in order, before IK and the other constraints.

### Nested skeletons

`skeleton.nested` (optional): `[{ id, name, slot, root, bones, slots, constraints, animations, animation, loop, speed,
offset }]`. A whole skeleton put in a slot (a character holding an animated prop). Its bones, slots, attachments,
constraints and animations are ordinary parts of this document: the editor merges them in from another project with
names prefixed `name/` (`addNestedSkeleton`), the nested root bone under a bone of this skeleton and the nested slots
after the host `slot` in the draw order. The record lists them (`bones` starts with `root`) and says what plays:

| Field | Meaning |
|---|---|
| `slot` | Host slot. The nested skeleton is shown while it has an attachment (the editor gives it an invisible point); key the slot's attachment off to hide it. Hidden, its bones are inactive like skin bones: not posed, not drawn, its constraints skipped |
| `animation` | One of `animations` it plays (or `null`: its setup pose), applied each frame before sliders and constraints |
| `loop`, `speed`, `offset` | Its clock: starts at `offset` seconds and advances by the frame time × `speed`; wraps when looping, else stops at the end |

Its animations are also in the document's list (marked `export: false`), so they can be edited and keyed like any
other; a skeleton-wide draw order key of the nested project becomes a draw order folder over its slots. Its state
machines, scripts, sounds and events are not brought in. Games can switch what it plays with `setNestedAnimation`.

## Attachments

| `type` | What it is |
|---|---|
| `region` | An image quad |
| `mesh` | `uvs`, `triangles`, `vertices` or per-vertex `weights: [{bone, x, y, weight}]`, and the `hull`. Optional `colors`: one `#rrggbb[aa]` per vertex, multiplied with the image, the attachment colour and the slot colour and blended across each triangle (gradients, shading, fades); ignored unless there is exactly one per vertex. Linked meshes use their parent's |
| `shape` | A rect, ellipse or polygon with fill and stroke |
| `boundingBox` | A hit polygon, or with `circle: {x, y, radius}` (slot-bone space) a bounding circle: `vertices` is then ignored (usually `[]`) and so are `weights`. In the world the centre goes through the slot bone's transform and the radius is scaled by √\|det\| of it (the bone's average scale). Circles are cheaper to test than polygons |
| `point` | A position and rotation on a bone |
| `text` | A text box whose content can be a template ([below](#text)) |
| `sequence` | Frame-by-frame animation ([below](#sequences)) |
| `particles` | A particle emitter ([below](#particles)) |
| `clipping` | A mask polygon `vertices` plus `end`: the slots after it in draw order, through the `end` slot (or to the end when `null`), are drawn only inside the outline. With `inverse: true` (optional, default false) they are drawn only *outside* it instead, for cut-outs and holes. The mask itself is not drawn, and one mask is active at a time |
| `outline` | A line and/or glow around other slots, drawn as one shape behind them, at this slot's place in the draw order. `color`, `width` (thickness, slot-bone units), optional `glow` (how far a soft edge reaches past the line, default 0) and `glowColor` (default `color`). It goes around the slots after it, through the `end` slot (or to the end when `null`); with `slots` (optional, a list of slot ids) only around those of them, as a group. The slot's colour multiplies both colours, so keying it changes or fades the line. Slots with an additive, multiply or screen blend, particles and text get no outline |
| `path` | A cubic bezier spline: `vertices` flat, three points per knot `[inX, inY, x, y, outX, outY]`, optional `weights` like a mesh, `closed`, `color` |

The 3.8–4.2 skeleton JSON importer maps a clipping attachment that names its own slot as its end to `end: null`.
This keeps the mask active for all following slots.

### Text

```jsonc
{ "type": "text", "text", "x", "y", "rotation", "width", "height", "font", "size", "weight", "color",
  "align": "left" | "center" | "right", "outline?", "outlineWidth?" }
```

The `width × height` box is centred at `x, y` in slot-bone space; it is the alignment frame and the hit area, and lines
are centred vertically in it. `text` is a template:

| Template | Shows |
|---|---|
| `{name}` | the state machine input `name` |
| `{name:pattern}` | a formatted number: `0.00` fixed decimals, `0.0#` optional ones, `#,##0` thousands separators, a leading `+` always signs, a trailing `%` multiplies by 100, other characters are copied (`{multiplier:0.00x}`) |
| `{{` / `}}` | literal braces |
| `{unknown}` | stays as written |

Hosts can replace the template per slot at runtime (`setText`).

`font` is a CSS-style family list (`"Noto Serif JP, Georgia, serif"`), walked in order as in CSS: a family the
document has `fonts` for (case-insensitive) uses the one whose weight is closest to the text's `weight`; a family
installed on the device uses that; others are skipped; the generic names (`serif`, `sans-serif`, `monospace`) map to
the platform's defaults. Put the document's family first to look the same everywhere.

## Fonts

`fonts` lists font files carried by the document: `src` is a data: URI (embedded) or a path relative to the document,
like images and audio; `family` is the name texts use; `weight` (default 400) and `style` (default `normal`) say which
face the file is. TrueType and OpenType files (`.ttf`, `.otf`) work everywhere; WOFF and WOFF2 only on the web. Binary
files store embedded fonts as raw bytes. Absent `fonts` means none.

### Sequences

`type: "sequence"` plays frame-by-frame animation.

- **Frames**: `frames` is the ordered list `[{ "image", "rect?": {x, y, width, height}, "trim?": {x, y, sourceWidth, sourceHeight} }]`:
  a whole image per frame, or a cell of a sprite-sheet image (`rect` in image pixels, y-down), optionally trimmed
  (`rect` sits at `trim.x, trim.y` inside the untrimmed frame).
- **Placement and tint**, as a region: `x, y, rotation, scaleX, scaleY, width, height` (the untrimmed frame size) and `color`.
- **Playback**: `fps`; `mode` (`loop`; `once`, hidden after the last frame; `pingPong`, forward then back without
  repeating the ends; `holdLast`); `offset` (frames added to the counter); optional `input` (a number input id).
- **Frame counter**: `floor(time × fps) + offset`, where time is the local time of the applied animation (or state), or
  the skeleton clock when nothing plays. A `sequence` timeline key, else the bound input's value, replaces
  `floor(time × fps)`.

Frames are images, so atlas packing and pruning include them.

### Particles

A `particles` attachment is an emitter on the slot's bone. Ranges are `[min, max]`, sampled per particle.

| Group | Fields |
|---|---|
| **Emission** | `emitting` (setup on/off), `rate` (per second), `bursts` (`[{time, count}]`, seconds into each cycle), `maxParticles`, `duration` (cycle length), `loop`, `prewarm` (start as if one cycle had run) |
| **Shape** | `shape`: `point`, `circle` (emits outwards), `box` (`width` across the direction, `height` along it) or `cone` (a mouth of half-width `radius`); at `x, y` in slot-bone space, emitting along `rotation` degrees ± `angle`/2. `space`: `world` (particles stay where they were born) or `local` (they move with the bone) |
| **Particles** | `lifetime`, `speed`, `gravity` (downwards, units/s²), `drag` (velocity decay per second), `startSize`/`endSize`, `startRotation`/`endRotation` (interpolated over the life) plus `angularVelocity`, `colors` (gradient stops `{t, color}` over the life, alpha included), `blend` |
| **Look** | `look`: `circle` (soft dot), `square`, `spark` (a streak along the velocity, `stretch` seconds long) or `image` (`image` id; packed images are drawn from their atlas page) |
| **Determinism** | `seed`: the simulation runs at fixed 1/60 s steps with a seeded generator (mixed with the slot name), so the same seed and time give the same particles |

## Animations and timelines

An animation has a `duration`, `timelines`, `events` and optional `audio` keys. It may also carry `export: false`
(left out of exports unless picked), `color` (for the editor's lists) and `markers`: `[{ "time", "name", "color?" }]`,
named points in time shown on the editor's timeline. Runtimes ignore `color` and `markers`.

On import from 3.8 skeleton JSON, adjacent rotation keys follow the shortest arc. For example, angles of 170° and
−170° become 170° and 190° before adding the setup rotation. In 4.x, the importer preserves the authored turns.
The skeleton JSON importer uses one easing curve per colour key. For separate 4.x channel curves, the first
changing channel sets the easing for that colour. Light and dark keys are handled separately.
An imported 4.x numeric curve can have equal endpoint values and still move in between. The importer splits
such a curve into two segments so each can use normalised value handles.
For imported 4.x curves, a normalised time handle can lie outside 0..1 while the time coordinate is still
monotone. The importer preserves such handles so the timing remains intact.
The skeleton JSON importer preserves source key and event times in seconds. Rounding these times can move
a stepped change past the frame that should display it.

| `target` | `property` | Notes |
|---|---|---|
| `bone` | `rotation`, `x`, `y`, `scaleX`, `scaleY`, `shearX`, `shearY` | |
| `bone` | `inherit` | String values `"normal"`, `"onlyTranslation"`, `"noRotation"`, `"noRotationStretch"`, `"noScale"`, always stepped: the bone uses the last key's mode at or before the time (the first key's before it); in a mix the side with alpha ≥ 0.5 wins; `setToSetupPose` restores the bone's own mode |
| `slot` | `color`, `attachment` | |
| `ik` | `mix`, `softness`, `bend`, `stretch`, `compress` | `bend`: 1 positive / -1 negative; `stretch`, `compress`: 1 on / 0 off. These three switch at keys |
| `transform` | `mix`, `mixRotate`, `mixTranslate`, `mixScale`, `mixShear` | `mix` multiplies all the mixes. A mix below 0 moves the bones away from the target |
| `path` | `position`, `spacing`, `mixRotate`, `mixX`, `mixY` | |
| `physics` | `mix`, `inertia`, `strength`, `damping`, `mass`, `gravity`, `wind` | |
| `sequence` (`id`: slot, `attachment`) | `frame` | The frame counter of a sequence |
| `particles` (`id`: slot) | `emitting` (boolean keys), `rate` | For the emitter the slot shows; switching `emitting` on restarts its cycle, so bursts replay |
| `deform` (`id`: slot, `attachment`) | `offsets` | Mesh, path or bounding-box offsets: flat x, y per vertex. With `layout: "influences"` (weighted attachments): flat x, y per bone influence, vertex by vertex in the order of `weights`, each in its bone's space |
| `drawOrder` (`id`: `"skeleton"`) | `order` | Slots back to front. Slots a key doesn't list keep their setup places; the listed ones fill the rest in order |
| `drawOrder` (`id`: a folder name, plus `slots`) | `order` | A **draw order folder**: reorders only `slots` (at least 2), among the places they hold after the skeleton-wide order, by the same rule within the folder. Lets layered parts (a hand in front of or behind the body) be keyed without fighting over one draw order key. Applies after the skeleton-wide draw order of the same animation; `id` is a label (the editor uses the folder path) |
| `skin` (`id`: `"skeleton"`) | `skin` | Values are skin ids, or `null` for the skin the game set. Switches at keys (the first key's skin before it); in a mix the side with alpha ≥ 0.5 wins. The next setup pose puts back the skin from before the first skin key |

A timeline of any target may have `delayed: true`: it does nothing before its first key, so the setup pose (or a lower
track) shows until then. Without it, the first key's value holds from time 0.

Each key is `{time, value, curve}`, where `curve` is `"linear"`, `"stepped"` or bezier handles `[cx1, cy1, cx2, cy2]`.
Attachment keys (`slot` / `attachment`) may also have `fade`: seconds over which the attachment shown before the key
(the previous key's, or for a first key what the slot showed) fades into this key's attachment, starting at the key.
The old one is drawn under the new one with alpha `min(1, 2(1 − p))` and the new one with `min(1, 2p)`, where `p` goes
from 0 to 1 over the fade; fading from or to no attachment (null), the one that is there fades linearly (`p` or
`1 − p`). Before a first key that has a fade, the slot keeps what it shows.

## State machines

A state machine has `inputs` (`bool`, `number`, `string`, `trigger`), `bindings`, `layers` of states and
transitions, `listeners` and `scripts`.

- **Layers** run in order. A layer's `blend` is `"replace"` (default: its keys take over) or `"add"`: its bone keys'
  change from the setup pose is added on top of the layers before it (breathing, a recoil or a head turn over any
  walk). Other keys (colours, attachments, constraint values) take over on either kind. See
  [runtime-spec.md §9.1](runtime-spec.md#91-advancedt-order).
- **Cross-fades**: a transition's `duration` (seconds) cross-fades from the old state to the new one, and its optional
  `curve` eases that fade like a key curve: `"linear"` (default), `"stepped"` (hold the old state, then switch) or
  bezier handles `[cx1, cy1, cx2, cy2]`, e.g. `[0.42, 0, 0.58, 1]` for ease-in-out. A transition taken while another
  fade is still running doesn't cut it short: the older states keep fading out under the new one. See
  [runtime-spec.md §5.1a](runtime-spec.md#51a-mix-chains-applyanimationsk-anim-time-alpha-mix).
- **Flow**: a state's `onComplete` names the state to go to once its animation has played through (after the first
  cycle when it loops). The state's own transitions are checked first, so a trigger can still interrupt it.
- **Conditions** on `string` inputs compare with `==` / `!=`.
- **Inputs on enter**: `inputs: [{input, value}]` sets bool, number or string inputs (not triggers) when the state is
  entered, e.g. an idle state that puts `multiplier` back to 1 after a crash or cash-out (op `setStateInput`).
- **Emitters**: a state's optional `emitters: [{slot, emitting}]` are applied when it is entered; listeners have the
  actions `{type: "setEmitter", slot, emitting}` and `{type: "emitParticles", slot, count}`.

**Input bindings**: each frame, after animations and script overrides, a binding maps its number input (or bool, as
0/1) linearly from `[inMin, inMax]` to `[outMin, outMax]`, clamped, and writes it to `object`'s `property`:

| `object` | `property` |
|---|---|
| bone | `rotation`, `x`, `y`, `scaleX`, `scaleY`, `shearX`, `shearY` |
| slot | `color` (hex outputs, blended per channel) or `alpha` |
| constraint | any keyable value listed under [timelines](#animations-and-timelines) |

Later bindings win on the same property.

## Audio

The optional `audio` section holds the files, buses and sounds.

| Part | What it is |
|---|---|
| **Assets** | Files (WAV, MP3, OGG): a `data:` URI or a path relative to the document, and `duration` in seconds (0 if unknown) |
| **Buses** | Named groups with `volume` and `muted`; new documents get `sfx` (`bus_sfx`), `music` and `ui` |
| **Sounds** | Play an asset through a bus (`null` = straight into the master) with their own `volume`, `rate` (pitch), `loop` and `fadeIn`/`fadeOut` seconds |

The gain of a playing sound is `master × bus.volume × sound.volume × key volume`, and 0 when the document, the bus or
the host mutes it. Sounds are played by:

- animation `audio` keys (unset fields use the sound's),
- an event's `audio` (every time it fires),
- state `sounds: [{ "sound", "on": "enter" | "exit", "action": "play" | "stop", "volume?" }]`,
- listener actions `{ "type": "playSound", "sound", "volume?" }` and `{ "type": "stopSound", "sound", "fade?" }`,
- listener action `{ "type": "setMute", "bus": id | null, "muted": true | false | "toggle" }`: mutes a bus (`null`: the
  master) while playing, on top of the saved mix (mute-music / mute-sound buttons).

Looping sounds started by a state or an animation stop (with their fade-out, or the transition's cross-fade if longer)
when it ends. Binary files store embedded audio as raw bytes.

## Images and the texture atlas

Images are embedded as `data:` URIs or stored as paths relative to the `.obone` file. An image whose `src` is `""`
exists only in the atlas.

When importing skeleton JSON, the importer keeps trailing spaces in atlas region names. It uses a transparent
placeholder for missing images and reports their paths in `missingImages`.
The skeleton JSON importer converts crops from atlas pages marked `pma: true` to straight alpha when saving
them as standalone images. Each page supplies its own flag.

The optional atlas (set with the `setAtlas` op) has `pages`, packed textures, and `regions`, each saying where an image
lives in a page:

- `x, y, width, height` is the packed rect in page pixels (y-down). It holds the part of the original
  `originalWidth × originalHeight` image that starts at `offsetX, offsetY` (offsets 0 and equal sizes when the image is
  not trimmed). Trimmed region attachments are shrunk to the packed part.
- Attachment uvs stay in 0..1 image space in the file; the runtime maps them into page space:
  `page_u = (x - offsetX + u × originalWidth) / page.width`, likewise for v.
- `rotated: true` means the image is stored turned 90° clockwise. It covers `height × width` page pixels at `x, y`, and
  image pixel `(ix, iy)` of the packed part sits at page `(x + height - iy, y + ix)`, so
  `page_u = (x + height + offsetY - v × originalHeight) / page.width` and
  `page_v = (y - offsetX + u × originalWidth) / page.height`.
- `atlas.scale` (optional) records that images were stored smaller than their asset size (region sizes are page pixels;
  uvs only use their ratios).
- `white` is a solid white block that untextured shapes sample from, so they batch with images.
- Pages are packed with 2 px padding by default, and edge pixels are extruded into half of the padding so linear
  filtering matches a loose texture (edge padding; see the packer options below).
- Several regions may share one rect (aliases: images with identical pixels after trimming). Each keeps its own
  offsets and original size.
- `empty: true` marks a fully transparent image that got no space ("ignore blank images"): the region points at a
  shared 1×1 transparent block with `originalWidth = originalHeight = 1`, so a renderer that knows nothing about the
  flag still samples only transparent pixels. Runtimes may skip such regions.

| Option | Meaning |
|---|---|
| **Premultiplied alpha** (`atlas.premultipliedAlpha: true`) | Page pixels are stored as rgb × a. Renderers upload such pages as they are (no premultiply on upload) and blend with `ONE, ONE_MINUS_SRC_ALPHA`; 2D-canvas renderers, which only composite straight alpha, divide by alpha once when they load the page. Loose images are always straight alpha |
| **Whitespace stripping** (`atlas.stripWhitespace`, informational) | Each image is packed by its visible bounds, recorded in the usual trim fields. Images that meshes sample keep everything their uvs cover, and particle images are never trimmed |
| **Polygon packing** (`atlas.polygons`, informational) | A region may carry `polygon`, a convex outline `[x0, y0, x1, y1, …]` in original image pixels (y-down, the same space as the offsets) that lies inside the packed rect and covers every visible pixel. Region attachments then draw that polygon (a triangle fan) instead of their quad: point `(px, py)` is placed at image uv `(px / originalWidth, py / originalHeight)` on the region's quad. Meshes, sequences and particles ignore it |
| **Filtering** (`atlas.filterMin`, `atlas.filterMag`) | Texture filter for the pages: `nearest`, `linear` (the default), `mipmap`, `mipmapNearestNearest`, `mipmapLinearNearest`, `mipmapNearestLinear`, `mipmapLinearLinear` (texel filter, then the filter between mip levels; `mipmap` is trilinear). Mipmap variants ask the renderer to generate mipmaps; as a mag filter they act as their texel filter |
| **Wrap** (`atlas.wrapX`, `atlas.wrapY`) | `clamp` (the default), `repeat` or `mirroredRepeat` |
| **Pixel format** (`atlas.pixelFormat`) | `RGBA8888` (the default), `RGB888`, `RGBA4444`, `RGB565` or `Alpha`: how a runtime may upload the pages to save memory. A hint only; the pages are always PNG or JPEG files |
| **Pages per skin** (`atlas.perSkin`, informational; `pages[].skin`) | An image that exactly one skin other than the default uses goes on pages of that skin's own (`skin`: the skin's id); everything else, the white block and blank images included, goes on shared pages (no `skin`). A game loads the shared pages plus the pages of the skins it shows (`atlasPagesForSkins`). Draw items name the page as usual; a page the game did not load draws nothing. Deleting a skin makes its pages shared |

The web renderers (`render-webgl`, Pixi, Three.js, CanvasKit) apply the filter and wrap settings to atlas pages;
Phaser has one filter per texture and applies `nearest` when `filterMag` is `nearest`; Canvas 2D can only turn
smoothing off, which it does for `filterMag: nearest`. Native runtimes read and ignore these fields. Loose images
always sample linear + clamp.

### Packer options

These shape the pages but are not recorded in the file (the Export dialog, `openbone export` and the MCP
`pack_atlas` / `export_file` tools take the same settings):

| Option | Default | Meaning |
|---|---|---|
| Padding | 2 | Empty pixels around each image and the page edges |
| Max width / height | 2048 | Largest page |
| Min width / height | 0 | Smallest page |
| Power of two, square, multiple of 4 | on, off, off | Page size rules |
| Rotate | off | Turn images 90° when that packs tighter |
| Scale | 1 | Store images at a fraction of their size (`auto`: just enough to fit one page). Several scales in one pack give one data file + page set each, named with a suffix per scale |
| Resample | bilinear | Scaled packs: `bilinear`, `bicubic` (the canvas's high-quality smoothing: Skia's cubic in Node and Chrome) or `nearest` |
| Strip whitespace, polygons | off | See above |
| Alpha threshold | 0 | Pixels with alpha at or below this count as transparent for trimming, polygons and the blank test |
| Alias | on | Identical images are stored once |
| Ignore blank images | on | Fully transparent images get no space (`empty` regions) |
| Edge padding | on | Repeat each image's edge pixels into half its padding, so filtering never reads the padding or a neighbour |
| Duplicate padding | on | With edge padding, opaque edge pixels are copied opaque (a hard edge like a loose texture); off copies them as colour only (alpha 0), so opaque edges fade out without a dark fringe |
| Bleed | on unless premultiplied | Fully transparent pixels take the colour of the nearest visible pixel (alpha stays 0), so filtering and scaling don't pull in black |
| Premultiplied alpha | off | See above |
| Page format | PNG | PNG or JPEG (with a quality). JPEG pages are opaque, so transparent art is filled in; a warning says so |
| Debug | off | Draw a magenta outline around every region (cyan around the white block), for checking a pack |

## Binary documents (`.obonb`)

The same document in a compact tagged encoding: about 40% of compact JSON, with embedded images and sounds stored as
raw bytes instead of base64. The editor, `<openbone-player>` and `parseDocument()` load either format.

**Layout**: the magic `OBNB`, a version byte (1), a varint count of strings followed by each string (varint byte length
+ UTF-8), then one value. Varints are unsigned LEB128. Each value starts with a tag byte:

| Tag | Value |
|---|---|
| `0` | null |
| `1` | false |
| `2` | true |
| `3` | unsigned varint |
| `4` | negative integer (varint of `-n-1`) |
| `5` | float32, little-endian |
| `6` | float64 |
| `7` | string (varint index into the string table) |
| `8` | array (varint length, then the values) |
| `9` | object (varint count, then key index + value pairs) |
| `10` | data URL (mime string index, varint length, raw bytes) |

> [!NOTE]
> Non-integer numbers are float32 by default and are rounded to 7 significant digits when read. Export with float64
> precision for a lossless file.
