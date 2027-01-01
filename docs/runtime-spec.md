# Runtime specification

← [Docs](README.md)

How the TypeScript runtime (`packages/runtime`, `packages/core`) turns a document into poses, draw lists, events,
audio commands and state-machine states. A port (C++, C#, Java, Swift, Dart…) that follows this text reproduces the
reference files in [`conformance/expected/`](../conformance/expected) (format: [`conformance/README.md`](../conformance/README.md),
generator: `conformance/generate.ts`). The file format itself is in [format.md](format.md); it is not repeated here.

Section headings cite `file:function`. Angles in documents are degrees, counter-clockwise, y-up. "wrap" always
means `wrapDeg` (§4.4).

> [!IMPORTANT]
> Where this text and the code disagree, the code wins and this file is the bug.

**Contents**

1. [Scope and conformance](#1-scope-and-conformance)
2. [Loading](#2-loading)
3. [Per-frame pipeline](#3-per-frame-pipeline)
4. [Maths](#4-maths)
5. [Timelines](#5-timelines)
6. [AnimationState](#6-animationstate)
7. [Constraints](#7-constraints)
8. [Skins, attachments and the draw list](#8-skins-attachments-and-the-draw-list)
9. [State machines](#9-state-machines)
10. [Events and audio commands](#10-events-and-audio-commands)
11. [Scripts](#11-scripts)
12. [Float sensitivity and porting traps](#12-float-sensitivity-and-porting-traps)

---

## 1. Scope and conformance

A port is conformant when, for every case of every `expected/*.json`, each sample matches within:

| quantity | tolerance |
| --- | --- |
| bone world `x, y`, draw `vertices`, `uvs` | 1e-3 |
| bone world `a, b, c, d` | 1e-4 |
| colours (`slots` colours, `color`, `dark`, `colors`) | 1/255 |
| particle draw `vertices` | 1e-2 (single-precision drift over many steps) |
| event `float`, audio numbers | 1e-4 |
| bounding-box `vertices` and `aabb` (§8.10) | 1e-3 |
| names, attachment names, `type`, `blend`, `texture`, `indices`, `clip`, `text`, event order, audio command order, `states`, bounding-box query results | exact |

Reference numbers are rounded to 4 decimals (`Math.round(n·1e4)/1e4`, `-0` → `0`), so compare after rounding the
same way or allow the extra ±5e-5. Out of scope: rendering itself (blending, texture filtering, text rasterising,
strokes), the editor, ops, and anything not observable in a sample.

Fixtures (`conformance/fixtures.ts`, listed in `conformance/README.md`) are focused rigs, one area each; the ones for
the features below are `rigging` (skin bones and a skin IK + physics that exist only in the `hero` skin, inherit-mode
keys, a custom constraint order with transform before IK, `referenceScale` 50) and `atlas-polygons` (the knight packed
with an octagon polygon per region and `premultipliedAlpha`). Setup and animation cases run once per skin, each on a
fresh instance with `setSkin(name)` called right after construction.

## 2. Loading

`core/document.ts:deserialize`, `core/binary.ts:deserializeBinary`, `core/document.ts:normalizeDocument`

1. **JSON (`.obone`)**: parse; reject unless `format === "openbone"`; reject `version > 2`; reject when `requires`
   (a list of strings, version 2) names a feature not in the runtime's list (`core/requirements.ts:KNOWN_FEATURES`:
   `inverseClipping`, `vertexColors`, `skinKeys`, `attachmentFades`, `drawOrderFolders`, `boundingCircles`,
   `nestedSkeletons`, `skinSets`, `outlines`, `delayedTimelines`, `stretchInherit`, `influenceDeforms`). The error names the missing features and says to update the runtime ("…is too old for this
   file: it uses X. Update the OpenBone runtime."); never load such a file part-way. Then normalise.
2. **Binary (`.obonb`)**: layout in [format.md § Binary](format.md#binary-documents-obonb). Decode to the same JSON
   value, then run step 1 on it. A `float32` value (tag 5) is widened and **rounded to 7 significant digits**:
   `Number(f32.toPrecision(7))` (JS rounds exact ties *up*, see §12). `float64` is used as is. Tag 10 becomes
   `data:<mime>;base64,<bytes>`.
3. **Normalisation** (in place; missing ⇒ default):
   - `scripts`, `stateMachines`, `events`, `skeleton.ik/transform/path/physics` ⇒ `[]`; each state machine `bindings` ⇒ `[]`.
   - IK: `softness` 0, `stretch` false, `compress` false (`uniform` absent ⇒ false at use).
   - Transform: `mixShear` 0, `offsetScaleX/Y` 0, `offsetShear` 0, `local` false, `relative` false.
   - Every `particles` attachment: each missing field from `core/particles.ts:defaultParticleSettings` (except `image`).
   - Nothing else is filled. `skeleton.sliders`, `slot.dark`, `animation.audio`, `event.volume`, `state.*` optional
     lists and the top-level `fonts` are treated as absent/empty where read.
4. **Linked meshes** are *not* resolved at load: the file already holds the parent's copied geometry
   (`core/linked.ts:syncLinkedMeshes` runs in the editor). A port treats a linked mesh as a plain mesh, except for
   deform lookup (§8.3).

**Skeleton construction** (`skeleton.ts:Skeleton.constructor`): bones in document order; a bone's parent is looked
up among bones *already created*, so a parent listed after its child makes the child a root (documents are
written parent-first, `core/document.ts:sortBones`). Slots whose bone is missing are dropped (they are absent from
`slots` in samples too). Atlas regions whose page or image is missing are ignored. The constructor ends with
`updateActive()` (§3.3, skin none), `setToSetupPose()` and **one `updateWorldTransform()`** (with no time pending:
this creates physics state at rest, §7.4). The active skin starts as none (`null`); `setSkin(ref)` finds a skin by id,
then by name (unknown or `null` ⇒ none), clears the "skin keyed" flag (below) and recomputes the active flags (§3.3).

**Skin keys** (`skeleton.ts:Skeleton.applySkinKey`, called by `skin` timelines, §5.1): the skeleton keeps a "skin keyed"
flag and `skinBeforeKeys`. The first skin key applied while the flag is off sets the flag and remembers the current
skin in `skinBeforeKeys`. The key's value is a skin id (an id no skin has counts as `null`) or `null`, which means
`skinBeforeKeys` (the skin the game set); when the resulting skin differs from the current one, it becomes current and
the active flags are recomputed (§3.3).

## 3. Per-frame pipeline

`instance.ts:OpenBoneInstance.advance(dt)`. Without a state machine:

```
animationState.update(dt)      // §6: times, events, audio, completion, queue
skeleton.setToSetupPose()      // §3.1
animationState.apply()         // §6: timelines, track order
skeleton.update(dt)            // adds dt (if > 0) to clock, physics pending time, particle pending time, nested clocks (§7.6)
skeleton.updateWorldTransform()// §3.2
```

With a state machine, `StateMachineInstance.advance(dt)` replaces all of it (§9).

```mermaid
flowchart LR
    A["animationState.update(dt)<br/>times · events · audio · queue"] --> B["setToSetupPose()"]
    B --> C["animationState.apply()<br/>timelines, track order"]
    C --> D["skeleton.update(dt)<br/>clock · physics · particles"]
    D --> E["updateWorldTransform()<br/>sliders → bones → constraints"]
    E -. "then, when the host draws" .-> F["drawList()"]
```

### 3.1 `skeleton.ts:Skeleton.setToSetupPose`
Bones' local pose and `inherit` ← bone data; slot colour ← `parseHex(color)`, dark ← `parseHex(dark)` or none, attachment name ←
`slot.attachment`, attachment fade cleared (`fadeFrom` null, `fadeProgress` 1), deform offsets and keyed sequence
frames cleared; `drawOrder` ← document slot order; when the "skin keyed" flag (§2) is on: flag off, and if the current
skin isn't `skinBeforeKeys`, it becomes current again with the active flags recomputed (§3.3);
`animationTime` ← null; constraint values ← setup values (`setupValues`: every keyable property from the constraint,
non-number ⇒ 0; transform constraints also get `mix = 1`; IK `bend = bendPositive ? 1 : -1`, `stretch`,
`compress` as 1/0); particle values cleared. **Not** reset: the skin set with `setSkin` and its active flags (§3.3), clock, physics state,
particle emitters, input values, text overrides.

### 3.2 `skeleton.ts:Skeleton.updateWorldTransform`
```
applyNested()                                   // §7.6, shows/hides nested skeletons and poses them
applySliders()                                  // §7.5, writes bones' local pose
root = [scaleX 0; 0 scaleY | x, y]              // skeleton placement, identity in the suite
for bone in bones (document order):
    if !bone.active: continue                   // §3.3: world left as it was
    bone.applied ← bone local pose              // resetApplied
    bone.world ← boneWorld(parent ? parent.world : root, applied, parent ? bone.inherit : "normal")
dt = pendingDt; pendingDt = 0
for c in constraintOrder(skeleton):             // core/constraints.ts, one list of every kind
    if c inactive (§3.3) or in a hidden nested skeleton (§7.6): continue
    ik ⇒ applyIk(c) §7.1 | transform ⇒ applyTransform(c) §7.2 | path ⇒ applyPath(c) §7.3 | physics ⇒ applyPhysics(c, dt) §7.4
if particleClock == "realtime" and particlePending > 0: advanceParticles(particlePending)   // §8.8
particlePending = 0
```
`bone.inherit` is the live inherit mode (setup value, or an `inherit` key, §5.1).
Constraints read their *live values* (setup values overwritten by timelines and bindings), not the data.

**Constraint order** (`core/constraints.ts:constraintOrder`): the default list is `ik`, `transform`, `path`,
`physics`, each in array order; `i` = index in that list. If no constraint has `order`, use the list as is. Otherwise
sort by key `k = order ?? i`, ties by `i` (so `order` values compare directly with default positions of unset
constraints):
```
list = [...ik, ...transform, ...path, ...physics]
if any c.order defined: list = stable sort of list by (c.order ?? index, index)
```

`bone.updateSubtree(root, includeSelf)` recomputes world matrices from `applied` for the bone (optionally) and all
descendants, depth-first, children in creation order. A constraint that changes a world matrix directly (IK stretch,
world-space transform constraints, path, physics) then calls `bone.syncApplied(root)`, which stores the matching
local values in `applied` (`core/math.ts:localFromWorld`: full decomposition for inherit `normal`, position only for
the other modes, shear X kept), so a later constraint that recomputes an ancestor's subtree keeps the result.
`syncApplied` decomposes with the bone's current (possibly keyed) inherit mode `bone.inherit`. `updateSubtree`
returns at once on an inactive bone (self and descendants untouched).

### 3.3 Skin bones and skin constraints (`skeleton.ts:Skeleton.updateActive`, `core/constraints.ts:skinRequired/activeBones`)
`SkinData.bones` / `SkinData.constraints` are id lists. A bone or constraint listed in **any** skin is *skin-only*: it is
active only while the current skin lists it. Recomputed by `setSkin` (skipped when the skin and the skin the flags were
computed for are both unchanged) and by the constructor; not by `setToSetupPose`.
```
reqBones = ∪ skin.bones ;  reqCons = ∪ skin.constraints        // over every skin, ids
mineB = set(current?.bones) ;  mineC = set(current?.constraints)
if reqBones empty: every bone active
else for b in bones (document order):                             // parent-first
    active(b) = (!b.parent or active(b.parent)) and (b ∉ reqBones or b ∈ mineB)
off(id) = bone exists and !active      // unknown id ⇒ not off
for c in constraintOrder:
    skip = c ∈ reqCons and c ∉ mineC
    if !skip and reqBones not empty:
        physics: skip = off(c.bone)
        path:    skip = any off(c.bones) or off(bone of slot c.target)
        ik, transform: skip = any off(c.bones) or off(c.target)
```
An inactive bone's children are inactive too (whatever they list). Effects of an inactive bone:
- not posed: no `resetApplied`/`updateWorld`, skipped by `updateSubtree`; its `world` keeps its last value
  (**identity** if it was never active, e.g. the suite's `default` cases; samples still record it);
- its slots: not drawn (`drawList` treats the attachment as none, so a clipping mask on it doesn't start, but a mask
  whose `end` is that slot still ends), no particle steps (the emitter is kept, frozen), `hitTest` false. Slot state
  (colour, attachment, deform) is still keyed;
- a weighted mesh on an active slot that names it reads its stale world.

Inactive constraints are skipped entirely (no live-value effect, physics state not advanced; the frame's `dt` is still
consumed). Timelines and bindings still write their live values.

## 4. Maths

`core/math.ts`. Matrices are 2×3 affine `{a b; c d | x y}`, column vectors: `world·(x,y) = (a·x + b·y + x0, c·x + d·y + y0)`.
`multiply(P, L)` is `P·L`. `invert` uses `det = a·d − b·c`, replaced by `1e-9` when exactly 0.

### 4.1 Local matrix (`localMatrix`)
```
rx = (rotation + shearX)·DEG ;  ry = (rotation + 90 + shearY)·DEG
a = cos(rx)·scaleX   b = cos(ry)·scaleY
c = sin(rx)·scaleX   d = sin(ry)·scaleY   x = x   y = y
```

### 4.2 Inherit modes (`boneWorld(P, local, inherit)`)
`L = localMatrix(local)`, `(wx, wy) = P·(local.x, local.y)`. Root bones always use `normal` with `P = root`.

| mode | linear part | translation |
| --- | --- | --- |
| `normal` | `P·L` | `P·(x,y)` |
| `onlyTranslation` | `L` | `(wx, wy)` |
| `noRotation` | `sx = hypot(P.a, P.c)`, `sy = hypot(P.b, P.d)`; `a = L.a·sx, b = L.b·sy, c = L.c·sx, d = L.d·sy` | `(wx, wy)` |
| `noRotationStretch` | `D = |P.a·P.d − P.b·P.c|`, `t = √(P.a² + P.b² + P.c² + P.d² + 2D)`; `t < 1e-12` ⇒ all 0; else `V = [xx xy; xy yy]`, `xx = (P.a² + P.b² + D)/t`, `xy = (P.a·P.c + P.b·P.d)/t`, `yy = (P.c² + P.d² + D)/t`; `V·L` | `(wx, wy)` |
| `noScale` | `sx = hypot(P.a,P.c) ‖ 1`, `sy = hypot(P.b,P.d) ‖ 1`; `N = [P.a/sx P.b/sy; P.c/sx P.d/sy]`; `N·L` | `(wx, wy)` |

`noRotation` loses parent reflection (magnitudes only) and applies the parent's scale along the child's own axes;
`noRotationStretch` also drops rotation and reflection but keeps the stretch where it shows in the world: `V` is the
symmetric part of `P = V·Q` (`Q` a rotation or reflection), so `V = √(P·Pᵀ)`; `noScale` keeps parent rotation, shear and reflection.

Derived values: `worldRotation = atan2(c, a)·RAD`, `worldScaleX = hypot(a, c)`, `worldScaleY = hypot(b, d)`.

### 4.3 Curves (`evalCurve`)
Key curve applies to the span from that key to the next. `linear` ⇒ `t`; `stepped` ⇒ hold the left key (handled in
sampling, §5). Bezier `[x1, y1, x2, y2]` (endpoints (0,0) and (1,1)) is solved **by bisection only**:
```
bx(s) = 3(1−s)²s·x1 + 3(1−s)s²·x2 + s³ ;  by(s) likewise with y1, y2
lo = 0; hi = 1; s = t
repeat 24 times:
    e = bx(s) − t
    if |e| < 1e-6: break
    if e > 0: hi = s else lo = s
    s = (lo + hi) / 2
return by(s)
```
The first probe is `s = t`, not 0.5. `y` may overshoot 0..1 (no clamp).

### 4.4 Angles
`wrapDeg(d)`: `d = fmod(d, 360)` (result has the sign of `d`, as JS `%`); `if d > 180: d −= 360 elif d ≤ −180: d += 360`.
Range (−180, 180]. `lerpAngle(a, b, t) = a + wrapDeg(b − a)·t` (used for mixing a bone rotation over the current
pose, §5.1). Interpolation *between keys* is plain linear on the stored values (no shortest path).

### 4.5 Colours (`parseHex`, `lerpColor`)
Remove the first `#`; a 3- or 4-digit string has each digit doubled; channel `i` = `parseInt(h[2i..2i+2], 16) / 255`;
alpha = 1 unless the string has ≥ 8 digits. Colours are RGBA doubles, *not* premultiplied, never clamped.
`lerpColor` is per-channel linear. Tints multiply per channel (`mulColor`).

## 5. Timelines

`animation.ts:applyAnimation(sk, anim, time, alpha)`. Timelines are applied in array order; empty timelines and
timelines whose target is missing are skipped; `alpha ≤ 0` does nothing. If `alpha ≥ 0.5` or
`sk.animationTime === null`, `sk.animationTime = time` (sequences follow it, §8.6).

**Delayed timelines.** A timeline of any target with `delayed: true` is skipped while `time < keys[0].time`: the value
under it stays (setup pose, lower tracks). Without the flag the first key holds from time 0. In a mix chain such a
timeline never counts as keying its value (§5.1a), at any time.

**Sampling** (`locate`): `time ≤ keys[0].time` ⇒ first key, no interpolation; `time ≥ last.time` ⇒ last key; else
binary search for the last key with `key.time ≤ time` (= `a`) and the next one (`b`),
`f = (time − a.time) / ((b.time − a.time) ‖ 1)`, `t = evalCurve(a.curve, f)`. If `a.curve` is `stepped` (or no `b`)
the value is `a.value`, else `lerp(a.value, b.value, t)`. Step sampling (`sampleStep`) returns `a.value`.
Arrays (`sampleArray`) lerp element-wise to the longer length, missing elements read as 0.

### 5.1 Per target

| target / property | value written |
| --- | --- |
| `bone` rotation | alpha ≥ 1: `bone.rotation = v`; otherwise `lerpAngle(bone.rotation, v, alpha)` (the shortest way round) |
| `bone` x, y, scaleX, scaleY, shearX, shearY | alpha ≥ 1: `v`; otherwise `lerp(cur, v, alpha)` |
| `bone` inherit | keys are inherit-mode strings, always stepped (curves ignored); if `alpha ≥ 0.5`: `bone.inherit = sampleStep` (else untouched). Reset to `data.inherit` by `setToSetupPose` |
| `slot` color | key colours lerped by `t` (stepped ⇒ left); `alpha ≥ 1` ⇒ replace, else `lerpColor(slot.color, v, alpha)` |
| `slot` dark | as colour; mixing base is current dark or `[0,0,0,1]` |
| `slot` attachment | if `alpha ≥ 0.5`: `a` = the key `locate` picks (index `i`). If `i = 0`, `time < a.time` and `a.fade > 0`: nothing (the slot keeps what it shows). Otherwise `from` = `keys[i−1].value` (`i > 0`) or the slot's current `attachmentName` (`i = 0`); `attachmentName = a.value` (null hides); if `a.fade > 0`, `a.time ≤ time < a.time + a.fade` and `from ≠ a.value`: `fadeFrom = from` (may be null: fading in from nothing), `fadeProgress = (time − a.time) / a.fade`; else `fadeFrom = null`, `fadeProgress = 1` (§8.4) |
| `ik` bend, stretch, compress | if `alpha ≥ 0.5`: `values[p] = Number(sampleStep)` (true ⇒ 1) |
| `ik` mix, softness; `transform` *; `path` *; `physics` * | `values[p] = lerp(values[p] ‖ 0, v, alpha)` (transform `mix` multiplies all four mixes, setup 1) |
| `particles` emitting | if `alpha ≥ 0.5`: `particleValues[slot].emitting = sampleStep` |
| `particles` rate | `rate = lerp(current rate ‖ attachment rate (0 if not particles), v, alpha)` |
| `deform` offsets | `v = sampleArray`; existing offsets and `alpha < 1` ⇒ element-wise `lerp(cur[i] ‖ 0, v[i], alpha)`; none and `alpha < 1` ⇒ `v·alpha`; else replace (store a copy) |
| `sequence` frame | if `alpha ≥ 0.5`: `slot.sequenceFrames[attachment] = sampleNumber` |
| `skin` | if `alpha ≥ 0.5`: `applySkinKey(sampleStep)` (§2) |
| `drawOrder` | if `alpha ≥ 0.5`: unlisted slots keep their setup (document) index; the listed slots that exist fill the remaining indices in listed order, back to front |
| `drawOrder` with `slots` (a folder) | if `alpha ≥ 0.5`, **after every other timeline of the animation** (in timeline order among folders): `places` = the indices in the current `drawOrder` of the slots in `slots` (ascending; nothing if fewer than 2); `members` = those slots sorted by setup index; within `members` apply the rule above (unlisted keep their index in `members`, the key's slots that are members fill the rest in key order, duplicates skipped); write the result into `places`; before its first key a folder holds that key's order, as every step timeline does (`animation.ts:applyFolderOrder`) |

`localTime(anim, total, loop)`: `d = animationDuration` (explicit `duration` if > 0, else the max time of every key,
event key and audio key); `d ≤ 0` ⇒ 0; loop ⇒ `((total % d) + d) % d`; else `clamp(total, 0, d)`.

### 5.1a Mix chains (`applyAnimation(sk, anim, time, alpha, mix)`)
A cross-fade can be interrupted by another before it ends, so the animations fading on a track or state-machine layer
form a chain, newest first. Each member fades in over the ones older than it with its own weight `w` (the newest's
eased mix; the oldest has nothing under it, `w = 1`). The chain is applied **oldest first**, each animation called
with `mix = {newer, weight}`: `weight` its own `w`, `newer` the links `{animations, weight}` of every newer member,
newest first.

Per timeline of the animation being applied:
- It **blends** and the chain is given ⇒ `alpha · chainAlpha(mix, tl)`:
  ```
  remaining = 1; claimed = 0
  for link in newer (newest first):
      if keys(link.animations, tl): claimed += remaining · link.weight
      remaining *= 1 − link.weight
  share = remaining · weight            // this animation's part of the final pose
  free  = 1 − claimed                   // what newer animations that key it left over
  return free > 1e-9 ? min(1, share / free) : 0
  ```
  Applied oldest first with ordinary lerps, these alphas give every animation its `share` of the value, and what no
  animation keys keeps the pose underneath (the setup pose on the first track / layer, the lower tracks' / layers'
  pose above it). So a value only an outgoing animation keys eases back to that pose and arrives there as the fade
  ends, instead of holding and snapping; and an interrupted fade carries on fading out under the new one instead of
  popping.
- It doesn't blend, or no chain is given ⇒ `own = alpha · weight` (no chain: `alpha`).
- Blends: bone x, y, rotation, scaleX/Y, shearX/Y; slot colour and dark; IK mix and softness; every transform, path and
  physics property; particle rate; deform offsets.
- Doesn't (switches at `own ≥ 0.5`, §5.1): bone inherit, slot attachment, IK bend/stretch/compress, particle emitting,
  sequence frame, draw order.
- "Keys" = one of the link's animations has a timeline that is not `delayed`, with at least one key and the same `target`, `id`, `property`
  and (deform, sequence) `attachment`.
- A timeline whose resulting alpha is ≤ 0 is skipped. `sk.animationTime = time` when `own ≥ 0.5` (or when unset).
- The older form `mixOut = {into, alpha: outAlpha}` is the chain `{newer: [{animations: into, weight: 1 − outAlpha}],
  weight: 1}`. With a single fade (outgoing at `alpha`, incoming lerped over it at `alpha · w`) the results are those
  of a plain cross-fade.

**Fade weight.** A fade of `duration` seconds with curve `c` (default `"linear"`) has, `mixTime` seconds in,
`w = clamp(evalCurve(c, duration > 0 ? min(1, mixTime / duration) : 1), 0, 1)` — the same curve evaluation as keys
(§5), clamped so overshooting curves don't push past either pose. `"stepped"` holds the outgoing pose to the end.

### 5.2 Events crossed (`animation.ts:eventsBetween`)
For total (unwrapped) times `prev` (exclusive) → `next` (inclusive), nothing if `next ≤ prev`. For each event key **in
array order** whose event exists: not looping or `d ≤ 0` ⇒ fire if `prev < k.time ≤ next`; looping ⇒ for each cycle
`c` from `floor(prev/d)` to `floor(next/d)`, fire if `prev < c·d + k.time ≤ next`. A fired event carries
`time = k.time` (the key's local time), `int/float/string` from the key or else the event, the event's `audio`/`volume`,
and the animation name. Audio keys use the same rule (`audio.ts:audioKeysBetween`), keeping their array index.

## 6. AnimationState

`animation-state.ts`. Each track holds a `TrackEntry {time = 0, prevTime = −1e-6, speed = 1, alpha = 1, mixingFrom,
mixTime, mixDuration, mixCurve = "linear", completedLoops = 0, additive = false}`. `mixingFrom` links to the entry faded from, which
may itself still be mixing from an older one (a chain, §5.1a); a chain is cut at 8 entries.
`entry.mixWeight = mixingFrom ? fade weight (§5.1a) of mixTime / (mixDuration ‖ 1) with mixCurve : 1`.
`AnimationState.defaultMixCurve` (linear) is the curve used when none is passed.

- `setAnimation(track, anim, loop, mix = 0.2, curve = defaultMixCurve)`: stops the current entry's looping sounds
  (fade `max(mix, fadeOut)`); if there was an entry and `mix > 0`, the new entry mixes from it (`mixingFrom = cur`,
  which keeps its own `mixingFrom`, `mixDuration = mix`, `mixCurve = curve`); queued entries for the track are
  dropped. The suite only calls it on an empty track 0.
- `addAnimation(track, anim, loop, delay, mix, curve = defaultMixCurve)`: empty track ⇒ start now; else queue.
- `update(dt)`: `audio.update(dt)`, then for each track in index order:
  ```
  e.prevTime = e.time > 0 ? e.time : min(e.prevTime, e.time)   // first step keeps −1e-6: keys at 0 fire once
  e.time += dt·e.speed
  for each entry m along e's mixingFrom chain: m.prevTime = m.time; m.time += dt·m.speed
  for each entry n from e along the chain while n.mixingFrom:
      n.mixTime += dt; if n.mixTime ≥ n.mixDuration: n.mixingFrom = null; stop   // drops everything older
  if dt > 0: play audio keys crossed (prevTime, time]   (§10), then for each event crossed:
             play its audio (owner = entry), emit "event"
  d = duration; if d > 0:
      loops = floor(time / d)
      if (loop ? loops > completedLoops : prevTime < d ≤ time): completedLoops = loops; emit "complete";
                                                                if !loop: stop the entry's looping sounds
  queued q for this track: if (q.delay > 0 ? time ≥ q.delay : (!loop && time ≥ d) || (loop && d > 0 && time ≥ d)):
      stop entry's loops (fade q.mix); q.entry.mixingFrom = e; mixDuration = q.mix; cut the chain at 8; replace;
      emit "start"
  ```
  Mixed-out entries fire no events or audio.
- `apply()`: tracks in index order (higher tracks lerp over lower ones). Chain `[e, e.mixingFrom, …]` (newest first),
  links `{animations: [n.animation], weight: n.mixWeight}`; for i from oldest to newest:
  `applyAnimation(n_i, n_i.localTime, e.alpha, {newer: links[0..i), weight: links[i].weight})` (§5.1a). With one fade:
  the outgoing animation at full alpha, the incoming one lerped over it at `alpha · mixWeight`. No fade: just
  `applyAnimation(e.animation, e.localTime, e.alpha)`.
- **Additive tracks** (`e.additive`, the newest entry's flag decides for its whole chain): the track adds its change
  from the setup pose to what lower tracks left instead of replacing it, like an additive slider (§7.5):
  ```
  inherit = bones any chain entry's animation has an "inherit" bone timeline for
  save bones' 7 local values and inherit modes; all bones ← setup pose (inherit too)
  run the chain as above with only the bone timelines of each animation (links too) and alpha 1
  per bone & property: delta = cur − setup (rotation: wrap(cur − setup)); value = saved + delta·e.alpha
  inherit: keep the saved mode unless e.alpha ≥ 0.5 and the bone is in `inherit`
  run the chain again with only the non-bone timelines of each animation (links too) and alpha e.alpha
  ```
  `alpha ≤ 0` skips the track. Root motion (§14) records only non-additive entries.

## 7. Constraints

All in `skeleton.ts`. Order per frame: sliders (before world transforms), then the active constraints in
`constraintOrder` (§3.2; default IK, transform, path, physics, each in array order). `root` is the skeleton placement
matrix. `det(m) = sign(a·d − b·c) ‖ 1`.

**Unit scale** (`Skeleton.unitScaleX/Y`): `usX = (skeleton.referenceScale ?? 100)/100 · sk.scaleX`,
`usY = (referenceScale ?? 100)/100 · sk.scaleY` (signed; `sk.scaleX/Y` = placement scale, 1 in the suite). Only IK
softness (`|usX|`) and physics wind (`usX`) / gravity (`usY`) use it.

### 7.1 IK (`applyIk`)
Skip if `mix ≤ 0`, the target is missing or no bone exists. `bendPositive = bend > 0`, `stretch = stretch > 0`,
`compress = compress > 0` (live values), `uniform = !!c.uniform`, `volume = !!c.volume`. `(tx, ty)` = target world position.

**One bone** `b`, parent matrix `P = parent ? parent.world : root`:
```
(dx, dy) = (tx − b.world.x, ty − b.world.y)
(lx, ly) = linear part of invert(P) · (dx, dy)
want = atan2(ly, lx)·RAD − applied.shearX
applied.rotation += wrap(want − applied.rotation)·mix;  b.updateWorld
len = data.length · worldScaleX(b.world)
if (stretch or compress) and len > 1e-6:
    k = hypot(dx, dy) / len
    if (k > 1 and stretch) or (k < 1 and compress):
        s = 1 + (k − 1)·mix;  world.a,c *= s
        u = uniform ? s : (volume and s > 1e-6) ? 1/s : 1;  world.b,d *= u;  b.syncApplied(root)
b.updateSubtree(root, false)
```

**Two bones** `p`, `ch` (`ch` should be `p`'s child); `compress` is ignored:
```
(px, py) = p.world position
l1 = |ch.world.pos − p.world.pos| ;  l2 = ch.data.length · worldScaleX(ch.world) ;  reach = l1 + l2
dRaw = |(tx, ty) − (px, py)|
near = |l1 − l2|
if uneven (below): reach, near = the arm's own
soft = min(softness·|usX|, reach)                         // softness = live value
dSoft = (soft > 1e-6 and dRaw > reach − soft) ? reach − soft + soft·(1 − exp(−(dRaw − (reach − soft)) / soft)) : dRaw
dEff = min(max(dSoft, near + 1e-4), reach − 1e-4)
(ux, uy) = dRaw > 1e-9 ? ((tx,ty) − (px,py)) / dRaw : (1, 0)
(ax, ay) = (px, py) + (ux, uy)·dEff                      // aim point
cosA = (l1² + dEff² − l2²) / ((2·l1·dEff) ‖ 1)
a1 = atan2(uy, ux) + (bendPositive ? −1 : +1)·acos(clamp(cosA, −1, 1))
curDir = atan2(ch.world.y − py, ch.world.x − px)
deltaP = wrap((a1 − curDir)·RAD) · det(p.parent ? p.parent.world : root)
pRot = p.applied.rotation;  cRot = ch.applied.rotation
p.applied.rotation = pRot + deltaP;  p.updateSubtree(root)           // full solve first
deltaC = wrap(atan2(ay − ch.world.y, ax − ch.world.x)·RAD − worldRotation(ch.world)) · det(p.world)
p.applied.rotation = pRot + deltaP·mix;  ch.applied.rotation = cRot + deltaC·mix
p.updateWorld; ch.updateWorld
if stretch and dRaw > dEff + 1e-9:
    s = 1 + (dRaw/dEff − 1)·mix;  u = uniform ? s : volume ? 1/s : 1
    p.world.a,c *= s;  p.world.b,d *= u
    ch.world = {a: ch.a·s, b: ch.b·u, c: ch.c·s, d: ch.d·u, pos: p.world·(ch.applied.x, ch.applied.y)}   // ignores ch inherit mode
ch.updateSubtree(root, false);  every other child of p: updateSubtree(root)
```

**Uneven arms** (`ik.ts:unevenArm`). With uneven scale or shear above a bone, its length changes as it turns and the
law of cosines no longer holds. This path replaces `reach`, `near` and the lines from `cosA` to `deltaC` when `ch` is a
child of `p`, `ch.inherit` is `normal`, `p` is a root bone or `p.inherit` is `normal`, and the arm is uneven and not
degenerate. Everything else (softness, mix, stretch) stays as above.
```
P = linear part of (p.parent ? p.parent.world : root)
K = localMatrix(p.applied with rotation 0)
even(M): X = M.a² + M.c²;  Y = M.b² + M.d²;  |X − Y| ≤ 1e-6·(X + Y) and |M.a·M.b + M.c·M.d| ≤ 1e-6·(X + Y)
even(P) and even(K) ⇒ not uneven
D = det(P)·det(K);  |D| < 1e-12 ⇒ not uneven
o = (ch.applied.x, ch.applied.y)
e = (cos, sin)(ch.applied.shearX·DEG) · ch.applied.scaleX · ch.data.length
|o| < 1e-6 or |e| < 1e-6 ⇒ not uneven
side = (bendPositive ? 1 : −1)·sign(D)
straight = atan2(o.y, o.x) − atan2(e.y, e.x)
tip(b) = K · (o + R(straight + side·b)·e) ;  g(b) = |tip(b)|          // R: rotation, radians

extreme(sign):                                                        // over b in 0..2π, STEP = 2π/64
    best = 0;  value = sign·g(0)
    for i in 1..63:  v = sign·g(i·STEP);  if v > value + 1e-9·|value|: value = v; best = i
    lo = (best − 1)·STEP;  hi = (best + 1)·STEP
    repeat 40 times:  m1 = lo + (hi − lo)/3;  m2 = hi − (hi − lo)/3
                      if sign·g(m1) < sign·g(m2): lo = m1 else hi = m2
    return (lo + hi)/2
far = extreme(1);  close = extreme(−1);  if close < far: close += 2π
(dx, dy) = linear part of invert(P) · (ux, uy) ;  k = hypot(dx, dy)
reach = g(far)/k ;  near = g(close)/k

solve (after dEff):
    want = dEff·k ;  out = far ;  into = close
    repeat 50 times:  mid = (out + into)/2;  if g(mid) > want: out = mid else into = mid
    b = (out + into)/2 ;  t = tip(b)
    deltaP = wrap((atan2(dy, dx) − atan2(t.y, t.x))·RAD − pRot)
    deltaC = wrap((straight + side·b)·RAD − cRot)
```

### 7.2 Transform (`applyTransform`)
`m = values.mix ‖ 1`; `mr = mixRotate·m`, `mt = mixTranslate·m`, `ms = mixScale·m`, `mh = mixShear·m`; skip if all
four are 0 or the target is missing. A channel whose mix is 0 is skipped; mixes below 0 apply like the others (the
bone moves the other way), in every mode. For each listed bone `b ≠ target`:

**Local** (`c.local`), on `applied` values (`p` = bone, `t` = target applied, `s` = target data):

| | absolute | relative |
| --- | --- | --- |
| rotation | `p.r += wrap(t.r + offR − p.r)·mr` | `p.r += (wrap(t.r − s.r) + offR)·mr` |
| x / y | `p.x += (t.x + offX − p.x)·mt` | `p.x += (t.x − s.x + offX)·mt` |
| scaleX / Y | `p.sx += (t.sx + offSX − p.sx)·ms` | `p.sx *= 1 + ((s.sx ? t.sx/s.sx : 1) − 1 + offSX)·ms` |
| shearY | `p.shY += (t.shY + offSh − p.shY)·mh` | `p.shY += (t.shY − s.shY + offSh)·mh` |

then `b.updateSubtree(root)` (self included).

**World** (default), on `w = b.world`, `t = target.world`. Helpers: `rotateAxes(w, r)` left-multiplies the linear part
by rotation `r` (no-op if `r === 0`); `skewOf(m) = wrap((atan2(d, b) − atan2(c, a))·RAD − 90)`;
`setSkew(w, k)`: `ly = hypot(b, d)`, `ang = atan2(c, a) + (90 + k)·DEG`, `b = cos(ang)·ly`, `d = sin(ang)·ly`.
Each channel runs only when its mix > 0, in this order:
- absolute: rotate `wrap(rot(t) + offR − rot(w))·mr`; translate toward `t·(offX, offY)` by `mt`;
  scale: `sx = |w col0| ‖ 1`, `kx = (sx + (|t col0| + offSX − sx)·ms) / sx` (same for y), `a,c *= kx`, `b,d *= ky`;
  shear: `setSkew(w, sb + wrap(skewOf(t) + offSh − sb)·mh)` with `sb = skewOf(w)`.
- relative, with `s` = target setup world (`core/setup.ts:setupWorld`, no constraints, then `root·s`; computed once
  and cached): rotate `(wrap(rot(t) − rot(s)) + offR)·mr`; `w.pos += (t.pos − s.pos + off)·mt`;
  `kx = 1 + (|t col0| / (|s col0| ‖ 1) − 1 + offSX)·ms` (y likewise); `setSkew(w, skewOf(w) + (wrap(skewOf(t) − skewOf(s)) + offSh)·mh)`.

then `b.updateSubtree(root, false)`.

**Property mapping** (`applyTransformMap`, when `c.map` is non-empty; replaces both tables above, offsets unused).
Mix per written channel: rotation `mr`, x/y `mt`, scaleX/scaleY `ms`, shearY `mh` (the skip-if-all-≤-0 rule above
still applies first). Source space `srcLocal = c.localSource ?? c.local`. Source value `S(ch)` of the target:

| ch | local, absolute | local, relative (`s` = target data) | world, absolute | world, relative (`s` = setup world, as above) |
| --- | --- | --- | --- | --- |
| rotation | `t.r` | `wrap(t.r − s.r)` | `rot(t)` | `wrap(rot(t) − rot(s))` |
| x / y | `t.x` | `t.x − s.x` | `t.pos.x` | `t.x − s.x` |
| scaleX / Y | `t.sx` | `(s.sx ? t.sx/s.sx : 1) − 1` | `\|t col0\|` | `\|t col0\| / (\|s col0\| ‖ 1) − 1` |
| shearY | `t.shY` | `t.shY − s.shY` | `skewOf(t)` | `wrap(skewOf(t) − skewOf(s))` |

Computed once per constraint (before any bone moves): for each mapping in order,
`v = offset + S(from)·scale`, then `v = max(min, v)` if `min` is set, `v = min(max, v)` if `max` is set, and
`V[to] += v` (mappings with the same `to` add up). Then for each listed bone `b ≠ target`, for `ch` in the order
rotation, x, y, scaleX, scaleY, shearY, skipping channels with no `V[ch]` or mix `m ≤ 0`:
- **local** (`c.local`, on `p = b.applied`): scale channels: relative `p.ch *= 1 + V·m`, absolute `p.ch += (V − p.ch)·m`;
  others: relative `p.ch += V·m`, absolute rotation/shearY `p.ch += wrap(V − p.ch)·m`, x/y `p.ch += (V − p.ch)·m`.
  After all channels: `b.updateSubtree(root)`.
- **world** (on `w = b.world`): rotation `rotateAxes(w, (rel ? V : wrap(V − rot(w)))·m·DEG)`; x `w.x += rel ? V·m :
  (V − w.x)·m` (y likewise); scaleX `cur = |w col0| ‖ 1`, `k = (rel ? cur·(1 + V·m) : cur + (V − cur)·m) / cur`,
  `w.a,c *= k` (scaleY: col1, `w.b,d`); shearY `sb = skewOf(w)`, `setSkew(w, sb + (rel ? V : wrap(V − sb))·m)`.
  After all channels: `b.syncApplied(root)`, `b.updateSubtree(root, false)`.

### 7.3 Path (`applyPath`)
Skip if `mixRotate, mixX, mixY` all ≤ 0, the target slot is missing or its current attachment is not a path.
Spline from the attachment's **world** vertices (§8.3, deform and weights included; float32-rounded) with
`core/path.ts:buildSpline`:
- knots = `floor(len/6)`; segments = `knots < 2 ? 0 : closed ? knots : knots − 1`; segment `s` = anchor `s`, out-handle `s`,
  in-handle `s+1`, anchor `s+1` (index `(s+1) % knots`).
- Arc-length table: 32 uniform parameter steps per segment, cumulative chord lengths (doubles). Total length `L`;
  skip if `L ≤ 1e-9`.
- `sample(dist)`: no segments ⇒ first anchor, angle 0. Closed ⇒ `dist = ((dist % L) + L) % L`. Open and `dist ≤ 0` or
  `dist ≥ L` ⇒ straight extension from the start (`point(0,0)`) or end (`point(last,1)`) along its tangent by
  `dist` or `dist − L`. Otherwise binary-search the table for the last entry `≤ dist` (`lo`, `hi = lo+1`),
  `f = (dist − T[lo]) / (T[hi] − T[lo])` (0 if span 0), `seg = min(segs−1, floor(lo/32))`,
  `t = (lo − seg·32 + f) / 32`, return `point(seg, min(1, t))`.
- **Constant speed off** (`constantSpeed === false`; unset or `true` is the arc-length rule above): same table,
  extension and wrapping, but after them `seg` = the first segment with `seg == segs−1` or `T[(seg+1)·32] > dist`
  (linear scan from 0), `start = T[seg·32]`, `span = T[(seg+1)·32] − start`, and
  `point(seg, span > 0 ? min(1, (dist − start)/span) : 0)`: the raw bezier parameter inside the segment (no
  constant-speed reparameterisation). The total length and so `percent` positions and spacing are unchanged.
- `point` = cubic bezier position; tangent = derivative, or if its squared length < 1e-12 the difference across
  `t ± 1e-3` (clamped), or if that is < 1e-18 the chord anchor→anchor; `angle = atan2`.

Placement:
```
lengths[i] = bone.data.length · worldScaleX(bone.world) ;  sum = Σ lengths
dist[0] = positionMode == percent ? position·L : position
gap_i = fixed: spacing | percent: spacing·L | proportional: spacing·L·(sum > 0 ? lengths[i]/sum : 1/n) | length: lengths[i] + spacing
dist[i+1] = dist[i] + gap_i ;  pts = sample(dist[0..n])        // all sampled before any bone moves
for i in bones (listed order):
    w.x += (pts[i].x − w.x)·mixX ;  w.y += (pts[i].y − w.y)·mixY
    if mixRotate > 0:
        ang = pts[i].angle
        if rotateMode != tangent:
            (dx, dy) = pts[i+1] − w.pos ;  d = hypot
            if d > 1e-6: ang = atan2(dy, dx);  if chainScale and lengths[i] > 1e-6: k = 1 + (d/lengths[i] − 1)·mixRotate; w.a,c *= k
        rotateAxes(w, wrap((ang + offsetRotation·DEG)·RAD − rot(w))·mixRotate·DEG)
    bone.updateSubtree(root, false)
```
Later bones are read after earlier bones' subtrees were recomputed.

### 7.4 Physics (`applyPhysics`)
State per constraint id: two particles `origin`, `tip` `{x, y, vx, vy, px, py}`, `lastO`, `lastT`, `time`, `steps`.
```
w = bone.world ;  len = data.length > 1e-6 ? data.length : 1
(ox, oy) = w.pos ;  (tx, ty) = w·(len, 0)
first call: particles at rest at (ox,oy) / (tx,ty), last = those, time = steps = 0
carry = 1 − clamp(inertia, 0, 1)
shift origin (x, px) by (ox − lastO)·carry, tip by (tx − lastT)·carry ;  lastO, lastT = current
h = 1 / max(1, fps ‖ 60)
time += dt ;  due = floor(time/h + 1e-6) ;  if due − steps > 8: steps = due − 8      // drop excess
k = min(max(0, strength) / max(1e-6, mass), 1/h²) ;  decay = exp(−max(0, damping)·h)
wind = values.wind · usX ;  gravity = values.gravity · usY      // signed: a flipped skeleton flips them
while steps < due:  step(origin → (ox,oy)), step(tip → (tx,ty)), steps++
    step(p, g): p.px,py = p.x,y
                p.vx = (p.vx + ((g.x − p.x)·k + wind)·h)·decay
                p.vy = (p.vy + ((g.y − p.y)·k − gravity)·h)·decay
                p.x += p.vx·h ;  p.y += p.vy·h
mix = clamp(values.mix, 0, 1) ;  if mix ≤ 0: return          // state still advanced
f = clamp(time/h − steps, 0, 1) ;  S(p) = p.prev + (p − p.prev)·f
w.x = ox + (S(origin).x − ox)·c.x·mix ;  w.y = oy + (S(origin).y − oy)·c.y·mix
if c.rotate > 0 or c.scaleX > 0:
    (dx, dy) = S(tip) − w.pos ;  d = hypot ;  if d > 1e-9:
        rotateAxes(w, wrap((atan2(dy,dx) − atan2(ty−oy, tx−ox))·RAD)·c.rotate·mix·DEG)
        if c.scaleX > 0 and data.length > 1e-6: s = 1 + (d/rest − 1)·c.scaleX·mix; w.a,c *= s   // rest = world distance origin→tip before simulating (len if 0)
            if c.volume and s > 1e-6: w.b,d /= s
bone.syncApplied(root) ;  bone.updateSubtree(root, false)
```
`dt` is everything passed to `Skeleton.update` since the previous `updateWorldTransform`. `x, y, rotate, scaleX`
are read from the data (not keyable); the rest from live values.

### 7.5 Sliders (`applySliders`)
Run first in `updateWorldTransform`, in array order, on the bones' **local pose** (which then persists until the next
`setToSetupPose`). Skip if `mix ≤ 0` or the animation is missing.
```
v = bone ? bone[property ‖ "rotation"] (local pose, as left by animations and earlier sliders; skip if bone missing)
    : input ? inputValues[input] ‖ first state-machine default for that input id ‖ 0
f = to == from ? 0 : (v − from)/(to − from) ;  f = loop ? f − floor(f) : clamp(f, 0, 1)
t = timeFrom ‖ 0 + f·((timeTo ‖ duration) − (timeFrom ‖ 0))
not additive: applyAnimation(anim, t, mix)     // every timeline type
additive:     save bones' 7 local values; all bones ← setup pose; applyAnimation(anim, t, 1)
              per bone & property: delta = cur − setup (rotation: wrap(cur − setup)); value = saved + delta·mix
              then the animation's non-bone timelines are applied with alpha = mix
```
`animationTime` is restored after all sliders. Additive inherit modes: the setup reset also resets `inherit`; afterwards
every bone gets its previous inherit mode back, except bones the slider's animation keys `inherit` for, which keep the
keyed mode when `mix ≥ 0.5` (stepped, like any discrete key).

### 7.6 Nested skeletons (`skeleton.ts:applyNested`)
`skeleton.nested` (format: Nested skeletons) lists skeletons merged into this one. Each has a clock, starting at its
`offset`, and an animation (its data's `animation`, unless the game changed it with `setNestedAnimation`; `null`
holds the setup pose). `update(dt)` with `dt > 0` adds `dt × speed` to every clock. In `updateWorldTransform`, before
sliders, for each nested skeleton in list order:
```
host = slot n.slot ; shown = host exists ∧ host.bone.active ∧ getAttachment(host) ≠ null      // §8.1
for id in n.bones: bone.active = shown ∧ bone.skinActive        // skinActive: the §3.3 result, kept separately
if !shown: n.constraints are skipped this frame (§3.2); continue
anim = the nested animation ; if anim: applyAnimation(anim, localTime(anim, clock, n.loop), 1)   // §5.1, alpha 1
```
`localTime` wraps by the duration when looping, else clamps to [0, duration] (as for state machine states).
`animationTime` (sequences) is restored afterwards, as for sliders. A nested skeleton's own nested skeletons come
after it in the list, so an outer one hides them with its bones first and they can still hide themselves. Events and
audio keys of nested animations are not collected.

`setNestedAnimation(name, animation|null, restart = true)` (name: the nested skeleton's name or id; animation: one of
its animations, by id, full name or the name without the `nested/` prefix) sets its animation and, with `restart`, its
clock to 0. `getNestedTime(name)` / `setNestedTime(name, t)` read and set a clock.

## 8. Skins, attachments and the draw list

### 8.1 Attachment lookup (`Skeleton.getAttachment`)
`skin.attachments[slotId][name] ?? skins[0].attachments[slotId][name] ?? null` — `skins[0]` is the default skin
whatever its name; `null` name ⇒ none. Slots on inactive bones (§3.3) draw nothing whatever this returns.

**Skin sets** (`core/document.ts:findSkin`, `skinSetSkin`): `setSkin(ref)`, skin keys (§5.1, value = a set's id) and
`restoreState` resolve a ref to a skin first (id or name), then to a skin set (`skeleton.skinSets[]`, id or name). A set
acts as one combined skin: id and name the set's; `attachments[slot][name]` from its `skins` in order, a later skin's
replacing an earlier one's of the same slot and name (the default skin still underneath, as above); `bones` and
`constraints` the union of its skins' lists (§3.3), in first-seen order. Unknown skin ids in `skins` are skipped.
`saveState` writes the set's id as the skin, like a skin's.

### 8.2 Quads: region, sequence, text (`attachmentWorldVertices`)
```
hw = width/2 · (text ? 1 : scaleX) ;  hh = height/2 · (text ? 1 : scaleY)
corners (y-up) TL(−hw, hh) TR(hw, hh) BR(hw, −hh) BL(−hw, −hh)
skew (not text; kx = tan(skewX·DEG), ky = tan(skewY·DEG)): (x, y) → (x + kx·y, y + ky·x)
rotate by rotation, add (att.x, att.y), then slot bone world
```
UVs `TL(0,0) TR(1,0) BR(1,1) BL(0,1)` (v down); indices `[0,1,2, 0,2,3]`.

### 8.3 Meshes and paths
Deform offsets: `name` = `linked.mesh` for a mesh with `linked.deform` if `slot.deform` or `slot.deformInfluences` has it,
else the own name. `(dx, dy)` comes from `slot.deform[name]`, per vertex.
- Unweighted: vertex `(vx + dx, vy + dy)` through the slot bone's world.
- Weighted: `Σ_inf weight · bone(inf).world·(inf.x + dx, inf.y + dy)` (missing bone ⇒ slot bone); the same `dx, dy`
  is added to every influence. `slot.deformInfluences[name]` (timelines with `layout: "influences"`) holds an x, y per
  influence, counted over all vertices in order; influence `k` also gets values `2k` and `2k + 1` of it added to `inf.x`
  and `inf.y`.
Deform values missing at the end of a short array count as 0. Mesh uvs are the file's `uvs`; indices its `triangles`.
`boundingBox` attachments are posed the same way as meshes and paths (optional `weights`, deform offsets by name).
Other polygons: shape outline (§8.5), `clipping` vertices, point `(x, y)` — all through the slot bone.
World vertices and uvs are stored as **float32**.

### 8.4 Draw list (`Skeleton.drawList`)
For each slot in `drawOrder`, with its current attachment (none if the slot's bone is inactive, §3.3):

| attachment | item |
| --- | --- |
| `clipping` | not drawn. If no mask is active and it has ≥ 3 points: becomes the active mask (polygon in world space, indices = earcut of the local vertices, `inverse` = the attachment's `inverse`, false when absent), ending at slot `end` (null = never). A mask met while one is active is ignored. |
| `region`, `mesh` | `color = slot.color × att.color`; skip if alpha ≤ 0. Region: quad (§8.2); packed regions with a polygon draw it instead, else trimmed packed regions shrink the quad (§8.7). Mesh: §8.3. `texture` = atlas page if the image is packed, else the image (null if missing — still emitted). `dark` = slot dark if set. `blend` = slot blend. Mesh with `colors` (one per vertex, else ignored): `colors` = 4 floats per vertex, each the parsed vertex colour × `color` (channel by channel); renderers use them as the per-vertex light colour in place of `color`, and `dark` applies as usual. |
| `sequence` | §8.6 |
| `particles` | §8.8 (`blend` = attachment blend) |
| `text` | `color = slot.color` (attachment colour goes to the text record); skip if alpha ≤ 0; vertices = the unscaled box quad; uvs/indices as a region; `texture` null; record content (§8.9). |
| `shape` | vertices = world outline; indices = earcut of the local outline; `color = slot.color × fill`; skip if alpha ≤ 0 unless it has a visible stroke (width > 0, stroke alpha × slot alpha > 0); texture = atlas white page with every uv at the white block's centre, else null with zero uvs. |
| `outline` | emits nothing yet: remembers its place in the list, for the step "Outlines" below |
| `boundingBox`, `point`, `path`, none | nothing |

**Attachment fades.** When the slot's bone is active and `p = fadeProgress < 1`: the old attachment is the one named
`fadeFrom`, looked up like the current one (none if `fadeFrom` is null or not found). If it differs from the current
attachment and neither is a `clipping`, the slot emits the items of the old attachment first, then those of the
current one, as in the table above, with alpha factors `min(1, 2·(1 − p))` for the old and `min(1, 2·p)` for the
current one when both exist; when only the old one exists its factor is `1 − p`, when only the current one, `p`. An
attachment whose factor is 0 emits nothing. Each item from an attachment with a factor `k < 1`
gets `color[3] × k`, every 4th value of `colors` × k (alpha) and `stroke.color[3] × k`; text records are unchanged
(renderers multiply text by `color`). Copy those colours: they may be shared with the slot.

After the slot's items: if a mask is active and its slot is not this slot, every item from this slot gets `clip`; then if
a mask is active and this slot's id equals its `end`, the mask ends (also when the slot drew nothing). The suite's
`clip` is the index of the mask among masks used in that sample, and items under an inverse mask also carry
`clipInverse: true` (absent otherwise). Renderers draw items under a normal mask only inside its polygon and items under
an inverse mask only outside it (stencil: test for "not written" instead of "written").

**Outlines** (`runtime/outline.ts`). An `outline` attachment covers the items added after it, up to and including those
of slot `end` when that slot comes later in the draw order (to the end of the list when it doesn't, or `end` is null).
When the list is complete, each outline, in draw order, puts flat-coloured, moved copies of its covered items into the
list at the place where it stood.

- `s = √|det|` of the outline slot's bone world matrix, `width = max(0, att.width) · s`, `glow = max(0, att.glow) · s`,
  `k` = the outline attachment's own fade factor (1 when not fading).
- Skipped items: `blend` not `normal`, particles, text, `color[3] ≤ 0`, no indices, and, when the attachment has
  `slots`, items of slots not in it. Items of other outlines are never covered.
- First, if `glow > 0`, the glow copies of every covered item; then, if `width > 0`, the line copies of every covered item.
- `w = width +` half the stroke width when the item is a shape with a visible stroke. `ring(r, n, start)` is the offsets
  `(r·cos a, r·sin a)`, `a = 2π·((i + start) / n)`, `i = 0 … n−1`.
  - Line: `ring(w, 16, 0)`, then `ring(w / 2, 8, 0.5)` (24 copies).
  - Glow: for `j = 1 … 4`, `ring(w + glow · j / 4, 12, 0 if j is odd else 0.5)` (48 copies).
- `rgb` = slot colour × attachment `color` (glow: `glowColor`, else `color`); `a` = that colour's alpha × `k` × the
  item's `color[3]`. Each copy's alpha, chosen so overlapping copies add up to about `a`: line `1` if `a ≥ 1`, else
  `1 − (1 − a)^(1/5)`; glow `1 − (1 − 0.8·min(1, a))^(1/24)`. No item when it is ≤ 0.
- The copies of one item are one item of `type` `outline` (several when they would exceed 16384 vertices: at most
  `max(1, ⌊16384 / vertices⌋)` copies each): its vertices plus each offset (float32), its uvs repeated, its indices shifted
  per copy, its `texture` and `clip`; `slot`, `attachment` and `blend` of the outline; `color = [rgb, copy alpha]`,
  `dark = rgb`; no `colors`, no stroke.

With `dark` equal to `color` the two-colour tint gives a flat colour with the texture's alpha, so a renderer that has the
tint needs nothing else. Draw such an item in a single pass: its copies overlap.

### 8.5 Shape outline (`core/geometry.ts:shapeOutline`, 32 segments)
rect, `r = min(radius, hw, hh)`: `r ≤ 0` ⇒ `(−hw,−hh) (hw,−hh) (hw,hh) (−hw,hh)`; else 4 arcs of `seg = max(2, round(32/4)) = 8`
steps (9 points each) centred at `(hw−r, −hh+r)` from −90°, `(hw−r, hh−r)` from 0°, `(−hw+r, hh−r)` from 90°,
`(−hw+r, −hh+r)` from 180°, point `i` at `start + 90·i/seg`. ellipse: `i = 0..31`, `(cos(2πi/32)·hw, sin(…)·hh)`.
polygon: `points`. Then rotate by `rotation` and add `(x, y)`. Triangulation: `earcut(outline)` (earcut 3.x); clipping
masks use `earcut(vertices)` too. Indices are compared exactly, so the port's earcut must match mapbox earcut 3.x output.

### 8.6 Sequences (`Skeleton.sequenceCounter`, `core/sequence.ts`)
```
counter = keyed frame k  ⇒ floor(k + 1e-6) + offset
        | input set (number input value, else its default) ⇒ floor(v + 1e-6) + offset
        | floor((animationTime ?? clock)·fps + 1e-6) + offset
index (count frames, f = floor(counter)):
  loop: ((f % n) + n) % n ;  once: f < 0 ? 0 : f ≥ n ? hidden : f ;  holdLast: clamp(f, 0, n−1)
  pingPong: n == 1 ? 0 : (k = ((f % P) + P) % P with P = 2n−2;  k < n ? k : P − k)
```
Item: hidden or missing image ⇒ none; `color = slot.color × att.color`, skip if alpha ≤ 0. Frame layout:
`uv = rect / imageSize` (`[u0,v0,u1,v1]`, whole image without `rect`); `quad` = `[trim.x/sw, trim.y/sh, (trim.x+rect.w)/sw, (trim.y+rect.h)/sh]`
or `[0,0,1,1]`. Packed and trimmed: intersect `uv` with the packed part, none if empty, map the quad fractions linearly.
Vertices: the region quad (§8.2), shrunk by `trimQuad(quad)` if the quad is not `[0,0,1,1]`. Uvs:
`[u0,v0, u1,v0, u1,v1, u0,v1]`, remapped if packed.

`trimQuad(q, [u0,v0,u1,v1])`: with `U = TR − TL`, `V = BL − TL`, corners `TL + U·u + V·v` for `(u0,v0) (u1,v0) (u1,v1) (u0,v1)`.

### 8.7 Packed atlas (`core/atlas.ts:atlasUvMap`, `remapUvs`)
For a region `r` on page `P`:
- not rotated: `u' = (r.x − offX)/P.w + u·origW/P.w`, `v' = (r.y − offY)/P.h + v·origH/P.h`
- rotated: `u' = (r.x + r.height + offY)/P.w − v·origH/P.w`, `v' = (r.y − offX)/P.h + u·origW/P.h`
Trimmed (`offsets ≠ 0` or size ≠ original): trim box `[offX/origW, offY/origH, (offX+w)/origW, (offY+h)/origH]`;
region quads use the remapped trim box uvs and `trimQuad` on vertices. Mesh uvs are remapped as is.
The white block's uv is its centre. Fixtures: `atlas-knight`, `atlas-walker`, `atlas-polygons`.
Aliased regions (several images sharing one rect) need nothing special: each region maps with its own offsets.
`empty` regions (blank images) point at a 1×1 transparent block with `origW = origH = 1`, so the formulas above
sample transparent pixels; a runtime may skip their draw items instead (the reference runtime keeps them).
The sampling fields (`filterMin`, `filterMag`, `wrapX`, `wrapY`, `pixelFormat`) don't change the draw list.
Neither does the document's `textureFilter`: `"nearest"` asks renderers to sample every image, and every atlas
page whose atlas sets no filter of its own, without smoothing (pixel art). An atlas's own `filterMin`/`filterMag` win
for its pages (`core/atlas.ts:textureSamplings`).

**Atlas per skin** (`AtlasPage.skin`, `AtlasData.perSkin`): changes nothing in the draw list either. Loaders read
`page.skin` (absent = shared) and offer `atlasPagesForSkins(skins)` (`core/atlas.ts`): every page without a `skin`,
plus the pages whose `skin` is one of the given skins (by id or name; null and unknown names add nothing), in file
order. A game loads only those pages; draw items that name a page it didn't load draw nothing.

**Polygons** (`AtlasRegion.polygon`, flat `[x0,y0,…]` in original-image pixels, y-down, like the offsets; used when
length ≥ 6; built in `Skeleton.constructor`). Only `region` attachments use it (sequences, meshes, particles and
hit-testing ignore it). With `n = length/2`:
```
img[i] = (polygon[2i]/origW, polygon[2i+1]/origH)             // float32, 0..1 of the original image
uvs    = remapUvs(img, atlasUvMap(r, P))                       // rotated regions handled by the map, as above
indices = fan: for i in 0..n−3: [0, i+1, i+2]                  // no earcut; polygon is convex
q = region quad (§8.2: TL, TR, BR, BL, untrimmed) ;  U = TR − TL ;  V = BL − TL
vertex i = TL + U·img[i].u + V·img[i].v                       // skeleton.ts:quadPoints, float32
```
The polygon replaces the trim (`trimQuad` is not applied: the polygon is already in original-image coordinates).

**`premultipliedAlpha`, `stripWhitespace`, `polygons`** change nothing in the draw list: same textures (page ids),
uvs and straight (non-premultiplied) vertex colours. `stripWhitespace`/`polygons` are informational (trimming is
already in the regions' offsets/sizes, polygons in `polygon`). Renderers (not in the contract): WebGL uploads
premultiplied pages as they are (`UNPACK_PREMULTIPLY_ALPHA_WEBGL` false, other textures premultiplied on upload) under
the same premultiplied blending; Canvas2D draws straight-alpha copies of those pages (`convertPremultiplied`).

### 8.8 Particles (`particles.ts`, `skeleton.ts:stepParticles/advanceParticles/particleItem`)
**Clock** (realtime): `acc = frac + dt`, `n = floor(acc/STEP + 1e-6)` with `STEP = 1/60`, take `min(n, 30)` steps,
`frac = clamp(acc − n·STEP, 0, STEP)`. Each step, for every slot **in document order**: attachment not particles ⇒
drop its emitter; no emitter or a different attachment object ⇒ new emitter; add pending `emitParticles` counts;
`emitter.step(STEP, slot.bone.world, particleValues[slot])`. All steps of one frame see the same bone matrix.

**RNG**: mulberry32, seed `(attachment.seed XOR fnv1a(slot.name)) >>> 0`. `fnv1a`: `h = 0x811c9dc5`; for each UTF-16
code unit `h = imul(h XOR unit, 0x01000193)`; unsigned. `next()`:
```
s = (s + 0x6D2B79F5) mod 2³² ;  t = s
t = imul(t ^ (t >>> 15), t | 1)
t ^= t + imul(t ^ (t >>> 7), t | 61)          // all mod 2³²
return ((t ^ (t >>> 14)) >>> 0) / 2³²
```
`range([a, b])` = `a` **without consuming** if `a == b`, else `a + (b − a)·next()`. `between(a, b)` always consumes.

**step(h, m, values)**: `emitting = values.emitting ?? data.emitting`, `rate = values.rate ?? data.rate`. On the
emitter's first step, if `emitting && prewarm && loop`: `last = m.pos`, run `advance(emitting = true)`
`min(600, ceil(duration/h − 1e-6))` times. Then `advance(emitting)`; `steps++`.

**advance**:
```
damp = drag > 0 ? exp(−drag·h) : 1
for each particle in order: age += h; drop if age ≥ life; vy −= gravity·h; vx,vy *= damp; x += vx·h; y += vy·h
if emitting and !wasEmitting: cycle = acc = 0          // also after restart()
wasEmitting = emitting
active = emitting and (loop or cycle < duration)
burst = pending; pending = 0; streamed = 0
if active:
    acc += max(0, rate)·h; streamed = floor(acc); acc −= streamed
    start = cycle; end = start + h; wraps = end ≥ duration − 1e-9; rest = end − duration
    for b in bursts: skip if b.time > duration + 1e-9
        if start − 1e-9 ≤ b.time < end − 1e-9: burst += b.count
        elif wraps and loop and b.time < rest − 1e-9: burst += b.count
    cycle = wraps ? (loop ? max(0, rest) : duration) : end
room = max(0, maxParticles − alive); nb = min(burst, room); ns = min(streamed, room − nb)
(lx, ly) = last ?? m.pos
nb × spawn(preAge 0, origin m.pos)
for i in 0..ns−1: k = (i+1)/ns; spawn(preAge (1−k)·h, origin lerp(l, m.pos, k))
last = m.pos
```
**spawn** (RNG calls in exactly this order):
```
rot = rotation·DEG; half = angle/2·DEG; f = s = 0
dir = rot + between(−half, half)
circle: a = next()·2π; r = sqrt(next())·radius; f = cos(a)·r; s = sin(a)·r; dir = rot + a
box:    s = between(−width/2, width/2); f = between(−height/2, height/2)
cone:   s = between(−radius, radius); if radius > 0: dir = rot + (s/radius)·half
pos = (x + f·cos rot − s·sin rot,  y + f·sin rot + s·cos rot);  speed = range(speed); vel = (cos dir, sin dir)·speed
world space: pos = linear(m)·pos + origin;  v = linear(m)·vel, renormalised to |speed| (0 if |v| ≤ 1e-9)
life = max(1e-3, range(lifetime)); size0 = range(startSize); size1 = range(endSize)
rot0 = range(startRotation); rot1 = range(endRotation); spin = range(angularVelocity)
if preAge > 0: age = preAge; vy −= gravity·preAge; x += vx·preAge; y += vy·preAge     // no drag
keep if age < life
```
Local-space particles live in slot-bone space (gravity acts along bone-space −y).

**geometry(frac, m, tint)** (at most 16383 particles), per particle in array order:
```
age = min(p.age + frac, life); t = age/life; pos = p.pos + p.vel·frac; vel = p.vel
local: pos = m·pos; vel = linear(m)·vel; sizeScale = sqrt(|det m|) (world: 1)
size = max(0, lerp(size0, size1, t))·sizeScale; c = gradient(t); alpha = c.a·tint.a; skip if size ≤ 0 or alpha ≤ 0
spark: sp = |vel|; len = size/2 + sp·stretch/2; ang = sp > 1e-6 ? atan2(vel) : (lerp(rot0,rot1,t) + spin·age)·DEG; U = (cos, sin)·len
else:  ang = (lerp(rot0,rot1,t) + spin·age)·DEG; U = (cos, sin)·size/2
V = perp(U)/|U|·size/2  with perp(x, y) = (−y, x)   (|U| = 0 ⇒ 1)
quad TL = pos − U + V, TR = pos + U + V, BR = pos + U − V, BL = pos − U − V; uvs unit; indices base+[0,1,2,0,2,3]
per-vertex colour = (c.rgb × tint.rgb, alpha)
```
`gradient`: stops sorted by `t` (stable) only if unsorted; clamp to first/last; else lerp between bracketing stops.
Item: none if no emitter for this attachment or no particle drawn. `color = slot.color`, `colors` per vertex.
Texture: `image` look ⇒ atlas page (uvs remapped) or the image, none if missing; `square` ⇒ white page with
centre uvs, else null with unit uvs; `circle`, `spark` ⇒ id `@openbone/particle-dot`.

### 8.9 Text (`Skeleton.textContent`, `core/template.ts`)
Recorded: `text` = `formatTemplate(override ?? att.text, lookup)`. `lookup(name)` = the running state machine's
input by id or name (triggers read `false`); without one, the default of the first non-trigger input with that name
across state machines. Template: fast path if no `{`/`}`; else replace `/\{\{|\}\}|\{([^{}:]+)(?::([^{}]*))?\}/g`:
`{{`→`{`, `}}`→`}`, `{name[:pattern]}` → value of `trim(name)` (unknown ⇒ left as written). Values: number with
pattern ⇒ `formatNumber`; number without ⇒ `String(Number(v.toFixed(6)))` (JS shortest form); others `String(v)`.

`formatNumber(v, pattern)`: match `^([^#0]*?)(\+?)([#0,]+)(?:\.([0#]+))?(%?)(.*)$` (dot-all) into
`prefix, plus, int, frac, pct, suffix`; no match ⇒ plain(v) + pattern. `%` ⇒ `v·100`; non-finite ⇒
`prefix + String(v) + pct + suffix`. `minFrac` = leading `0`s of `frac`, `maxFrac = |frac|`; `s = |v|.toFixed(maxFrac)`;
strip up to `maxFrac − minFrac` trailing zeros (and a bare `.`); pad the integer part to the number of `0`s in `int`;
if that count is 0, the integer part is `"0"` and a fraction remains, drop it; `,` in `int` ⇒ thousands separators;
sign `-` only if negative and some digit is non-zero, else `+` if `plus` and not negative.

Also emitted (not compared by the suite): font, size, weight, align, box size, fill/outline colours,
`matrix = bone.world · [cos −sin; sin cos | x, y]`.

Choosing a face (renderers, not the suite), like CSS: walk the families in `font` in order. A family the document's
`fonts` has (case-insensitive) gives its face whose weight is closest to the text's (`core/fonts.ts:pickDocumentFont`);
a family installed on the device (or a generic name: serif, sans-serif, monospace…) uses the installed font; any
other family is skipped. List the document's family first to look the same on every device.

### 8.10 Bounding-box queries (`bounds.ts:SkeletonBounds`, `Skeleton.boundingBoxes()`)
A snapshot of the current world pose, in skeleton space (y up, the draw list's coordinates):
- `boxes`: for each slot in `drawOrder` whose bone is active and whose **current** attachment is a `boundingBox` with
  ≥ 6 vertex numbers: `{slot, attachment name, vertices}` (world vertices per §8.3, float32) and the box's own
  min/max. A bounding box with `circle` (radius > 0) is a **circle** instead: `vertices` empty, `circle = [cx, cy, r]`
  with `(cx, cy) = apply(bone.world, x, y)` and `r = radius·√|a·d − b·c|` of the slot bone's world matrix (doubles;
  `skeleton.ts:boundingCircle`), min/max `cx ± r`, `cy ± r`. (Listeners use a wider hit rule, §9.5; the query API only sees current bounding boxes.)
- overall `minX, minY, maxX, maxY` over all boxes; all `0` when there is none.
- `aabbContainsPoint(x, y)`: boxes not empty and `minX ≤ x ≤ maxX`, `minY ≤ y ≤ maxY`.
- `aabbIntersects(x0, y0, x1, y1)`: boxes not empty and `x0 ≤ maxX && x1 ≥ minX && y0 ≤ maxY && y1 ≥ minY`.
- `containsPoint(x, y)` / `containsPointAll`: the first / every box (in order) with the point inside its own min/max
  (inclusive) and `pointInPolygon` (even-odd, §9.5) — for a circle `(x−cx)² + (y−cy)² ≤ r²`; null / empty if none.
- `intersectsSegment(x1, y1, x2, y2)` / `intersectsSegmentAll`: a box is touched when the segment's bounding rect is
  not strictly outside the box's min/max, and some edge (`v[j] → v[i]`, `j` the previous vertex, starting with
  `j = last`) satisfies `segmentsIntersect`, or `pointInPolygon(x1, y1)`. A circle is touched when
  `segmentDistanceSq(cx, cy, x1, y1, x2, y2) ≤ r²`: with `d = p2 − p1`, `len = d·d`, `t = len > 0 ? ((c − p1)·d)/len : 0`
  clamped to [0, 1], the squared distance from `c` to `p1 + d·t`.
- `segmentsIntersect(p1, p2, p3, p4)` (doubles): `d = (x2−x1)(y4−y3) − (y2−y1)(x4−x3)`; `d == 0` ⇒ false;
  `ua = ((x3−x1)(y4−y3) − (y3−y1)(x4−x3))/d`, `ub = ((x3−x1)(y2−y1) − (y3−y1)(x2−x1))/d`; true if both in [0, 1].
- `intersectsBounds(other)`: null unless `aabbIntersects(other.minX, other.minY, other.maxX, other.maxY)`; else the
  first pair `[mine, theirs]` (mine outer loop, theirs inner, both in order) whose min/max overlap (inclusive) and
  where some edge of mine (`segmentsIntersect` against each edge of theirs) crosses, or mine's first vertex is
  inside theirs, or theirs' first vertex is inside mine. With circles (after the min/max check): two circles overlap
  when `(cx₁−cx₂)² + (cy₁−cy₂)² ≤ (r₁+r₂)²`; a circle and a polygon when the centre is inside the polygon
  (`pointInPolygon`) or some edge (`v[j] → v[i]`, `j = last` first) has `segmentDistanceSq ≤ r²`.

## 9. State machines

`state-machine.ts:StateMachineInstance`. Inputs start at their defaults (triggers `false`). Layers each hold
`current`, `exited` and `fades`: the cross-fade chain, newest first, each `{state (null = the exit), mixTime,
mixDuration, curve}`; `fades[0].state` is `current` (or null when exited). A state instance has `time = 0`,
`prevTime = −1e-6`.

### 9.1 `advance(dt)` order
```
1  first call only: start()  — load every machine script (onStart each), then per layer enter(entry, mix 0)
2  elapsed += dt;  audio.update(dt)
3  processPointer()                                    // §9.5
4  onUpdate(dt): machine scripts, then each layer's current-state scripts
5  per layer: settle(l)                                // §9.3
6  clear all fired triggers
7  per layer: for each fade's state s: s.prevTime = s.time > 0 ? s.time : min(s.prevTime, s.time); s.time += dt·speed
             if current and dt > 0: collectEvents(current)          // §9.4
             for i in 0 … fades.length − 2 (the oldest isn't fading): fades[i].mixTime += dt
                 if fades[i].mixTime ≥ fades[i].mixDuration: fades.length = i + 1; stop   // drops the older ones
8  skeleton.setToSetupPose()
   per layer: w(f, i) = i is the last of its chain ? 1 : fade weight of f (§5.1a: mixTime/mixDuration, f.curve)
              exiting = fades[0].state is null
              scale = exiting ? 1 − w(fades[0]) (1 if it's alone) : 1;  chain = exiting ? fades[1…] : fades
              links = chain mapped to {animations: animations(state), weight: w}
              for i from chain.length − 1 down to 0: applyState(chain[i].state, scale, {newer: links[0..i), weight: links[i].weight})
              a layer with blend "add" wraps the loop in additive(…), below
9  script overrides: bone props (Object.assign onto the local pose), slot colour (parseHex) and attachment (which also clears the slot's fade: fadeFrom null, fadeProgress 1)
10 every number input → skeleton.inputValues;  emitter overrides → particleValues[slot].emitting
11 applyBindings()                                     // §9.6
12 skeleton.update(dt); skeleton.updateWorldTransform()
13 pending events in order: emit "event"; machine scripts onEvent(e); current-state scripts onEvent(e)
```
`activeStates`: per layer, `"exit"` if exited, else the current state's name or null.

**Additive layers** (`blend: "add"`; absent or `"replace"` is the normal layer above). `additive(apply)`:
```
save every bone's 7 local values (x, y, rotation, scaleX, scaleY, shearX, shearY) and its inherit mode
every bone ← setup pose (inherit too)
apply()                                   // the layer's from/current lines of step 8, unchanged
per bone: x = saved.x + (x − setup.x);  y, scaleX, scaleY, shearX, shearY the same way
          rotation = saved.rotation + wrap(rotation − setup.rotation)       // wrap to (−180, 180]
          if inherit == setup inherit: inherit = saved inherit             // keyed modes stay
```
Non-bone timelines (slot colour and attachment, draw order, constraint values, deform, particles…) apply as on any
layer: they mix onto what earlier layers left, with the same alphas. Fading inside an additive layer fades its bone
change towards zero (the setup pose underneath).

### 9.2 Entering a state (`enter(l, state, mix, curve)`)
If there is a current state: dispose its scripts, stop its looping sounds (fade `max(mix, fadeOut)`), run its
`exit` sound hooks. `older = mix > 0 ? fades[0 … 7) : []` (an interrupted fade keeps fading out under the new one;
the chain is cut at 8). Exit state: `exited = true`, `current = null`, `fades = [{null, 0, mix, curve}, …older]` (the
layer fades out and never evaluates again). Otherwise: new instance; `fades = [{instance, 0, mix, curve}, …older]`;
`exited = false`; `enter` sound hooks (owner = instance,
tag `hook:<sound>`); `emitters` (`setEmitter`: override, and restart the emitter if switching on); `inputs`
(`setInput`, only for inputs that exist); state scripts loaded fresh and `onStart` called. Emits `stateChange`.

### 9.3 Transitions (`settle`, `evaluate`, `canTake`, `conditionPasses`, `progress`)
`settle`: up to 4 hops per layer: `t = evaluate(l)`; stop if null; else remove from the fired set every input named in
`t`'s conditions. `evaluate`: nothing if exited. Candidates = transitions with `from` = current id or `@any`, stably
sorted specific-first. Take the first with `canTake` whose target state exists (one to a missing state is skipped and
keeps its triggers); enter it with `duration` and `curve` (default `"linear"`). If none: if the current state has `onComplete` and `progress ≥ 1`, enter it with mix **0.1** and return null.
```
canTake(t, s):
  from != @any and to == s.id and no conditions ⇒ false
  from == @any and to == s.id ⇒ false
  exitTime = t.exitTime ?? (no conditions ? 1 : null)
  exitTime != null and s and progress(s) < exitTime ⇒ false
  every condition passes
progress(s) = d > 0 ? s.time / d : 1     with d = duration of s.data.animation; for blend1d, of the stronger entry
                                         of blendPair (hi if t ≥ 0.5, else lo); exit states have none ⇒ 1
```
Conditions: trigger ⇒ fired this frame. Otherwise `v` = input value, `w` = condition value. String inputs: `==`/`!=`
compare `String(v)` and `String(w)`. `==`: `v === w` (strict: `true ≠ 1`) or both numbers within 1e-9. `!=`: `v !== w`
(strict, no epsilon). `> < >= <=`: `Number(v)` vs `Number(w)` (bool ⇒ 0/1). Missing input ⇒ false.
Transitions use state time from *before* this frame's increment.

### 9.4 Applying states and collecting events
`applyState(s, alpha, chain)`. `animation` state: `applyAnimation(anim, localTime(anim, s.time, loop), alpha, chain)`. `blend1d`: `v = Number(input ?? 0)`;
entries sorted by value (stable); `v ≥ last` ⇒ `lo = hi = last, t = 0`; else the first `i` with
`e[i] ≤ v ≤ e[i+1]` gives `lo, hi`, `t = (v − lo)/((hi − lo) ‖ 1)`; below the first ⇒ `lo = hi = first`. Apply `lo` at
`alpha`, then `hi` at `alpha·t` if it is a different animation and `t > 0` (each with its own `localTime`).
Both calls pass the same `chain` (§5.1a). `animations(state)`: `[anim]` for an animation state (none if missing), the
blend pair `[lo, hi]` (missing ones left out; `hi` included even when `t = 0` or `hi == lo`) for blend1d, none otherwise.
`collectEvents(current)` (only the current state; for blend1d only `t ≥ 0.5 ? hi : lo`): audio keys crossed
`(prevTime, time]` (owner = state instance), then each event crossed: play its audio (owner = state instance) and
queue it for step 13.

### 9.5 Pointer and listeners (`pointer`, `processPointer`, `hit`, `runActions`)
`pointer(type, x, y)` queues `{type, x, y}` in skeleton space. Processing each queued event in order: update
`pointer()` state (`down` true on down, false on up); machine scripts `onPointer({type, x, y})`; then every listener in
order: `hit` = slot null ? true : `hitTest(slot)`, where the hit polygon is the current attachment if it is a bounding
box, else the first `boundingBox` among the slot's attachments (default skin's names overlaid by the active skin's, JS
object key order), else the current attachment (shape/clipping/region/sequence/text polygon, mesh hull = first
`hull` vertices), tested with the even-odd rule (`core/math.ts:pointInPolygon`). A bounding circle (§8.10) is tested
exactly: `(x−cx)² + (y−cy)² ≤ r²`. It uses **last frame's** world pose.

| listener event | fires when |
| --- | --- |
| down / up / move | the pointer event has that type and `hit` |
| click | on `down` with hit: mark pressed; on `up`: fire if hit and pressed; unmark |
| enter / exit | any pointer event: `hit` and not hovered ⇒ hovered, fire enter; not `hit` and hovered ⇒ unhovered, fire exit |

Actions, in order: `setInput` (by id or name); `toggleInput` (`setInput(id, !value)`); `fireTrigger`; `reportEvent`
(event by id: play its audio, unowned; queue `{name, id, time: elapsed, int, float, string}`); `playSound`
(unowned, source `listener:<name>`); `stopSound` (every instance, fade default the sound's fadeOut); `runScript`
(the machine-level handle for that script, call `fn`); `setEmitter`; `emitParticles` (added on the next particle step);
`setMute` (bus id or null = master; `"toggle"` flips the current state, which starts from the document's `muted`
flags; emits a `mix` audio command `{type: "mix", bus, muted}` that backends apply on top of the saved mix). It goes
through `setBusMute` below.

`setInput(ref, value)`: trigger ⇒ `fire`; string ⇒ `String(value)`; bool ⇒ string `"true"` or truthiness; number ⇒
`Number(value)`, ignored if not finite. No change ⇒ no `inputChange`. Otherwise store it; then, for a bool input with
`mutes` (a bus id, or null = the master), `setMute(mutes, value)` (a `mix` command); then `inputChange`. `fire` marks
the trigger fired until step 6.

`setBusMute(bus, muted)` (setMute actions, and the host's bus-mute call): `next` = `muted`, or for `"toggle"` the
opposite of the bus's current state. If a bool input owns that bus (`mutes` equal to `bus`, first in input order) and
its value differs from `next`, `setInput(owner, next)`; otherwise `setMute(bus, next)`. Returns `next`.

Owned mutes at start (before the scripts' `onStart`): for each bool input with `mutes`, in order: value true ⇒
`setMute(mutes, true)`; else if that bus is already muted (the document's flag) ⇒ the value becomes true, with no
`inputChange`.

### 9.6 Bindings (`applyBindings`)
In array order, for each binding whose input exists and whose value as a number (bool ⇒ 0/1) is finite (a text input
is skipped): `t = bindingT(Number(value), inMin, inMax)` where `bindingT` =
`inMax == inMin ? (v ≥ inMax ? 1 : 0) : clamp((v − inMin)/(inMax − inMin), 0, 1)`. Bone: local `property` =
`outMin + (outMax − outMin)·t`. Slot `alpha`: replace colour alpha; slot `color`: colour = per-channel lerp of
`parseHex(outMin)`, `parseHex(outMax)` (replaces RGBA). Constraint targets: live value `property` = lerp.

## 10. Events and audio commands

`audio.ts:AudioDirector` (one per AnimationState and per state machine). Commands, in emission order:
`play {id, sound, asset, bus, volume, rate, loop, fadeIn, source}`, `stop {id, fade}`, `fade {id, volume, duration}`.

- `play(ref, {volume, rate, loop, owner, tag, source})`: `resolveSound` = sound by id, then name; else audio asset by
  id, then name, played as `{id = asset id, bus = id of the bus named "sfx" or null, volume 1, rate 1, loop false,
  fades 0}`; unknown ⇒ nothing. `loop = opt ?? sound.loop`; a looping play with a tag whose `(owner, tag)` is already
  playing and looping is skipped (no command). `volume = sound.volume × (opt ?? 1)`, `rate = opt ?? sound.rate`,
  `fadeIn = sound.fadeIn`. Bookkeeping end time: loop ⇒ never; else `now + (assetDuration > 0 ? duration/rate : 10)`.
- `update(dt)`: `now += dt`; forget instances whose end time ≤ now (no command).
- `stop(id, fade ?? sound.fadeOut)`; `stopSound(ref, fade)` stops every instance of that sound;
  `stopOwner(owner, fade = 0)` stops the owner's *looping* instances with `max(fade, fadeOut)`; `stopAll()` uses fade 0.
- Audio keys: `play(key.sound, {volume, rate, loop from the key, owner, tag: "<animId>#<keyIndex>", source: "key:<anim name>"})`.
  Event audio: `source "event:<event name>"`; state hooks `"state:<state name>"`; listeners `"listener:<listener name>"`.
- Ids are fresh strings (`play_<n>`); the suite renumbers them `p1, p2, …` per case in order of first appearance,
  so a port only needs unique ids consistently reused by its `stop`/`fade` commands.

Event records in the suite: `{name, time, int, float, string}` where `time` is the key's local time for animation
events and `elapsed` (after the increment) for listener and script events. Within one frame, animation events come
out in key-array order (cycles ascending per key), not time order.

## 11. Scripts

`scripting.ts`, `scripting/src/index.ts` (QuickJS host, used by the suite). A script is JavaScript defining optional
global functions; it sees only the global `ob` (and `console.log` → `ob.log`). Arguments and return values cross the
boundary as JSON (so `undefined` fields disappear). Errors and timeouts (16 ms per call, 50 ms for load) are
reported as `error` and swallowed. Hosts on a JIT-compiled engine may give each function's first call the load budget
instead, to cover warm-up (the C# Jint host does).

| hook | when |
| --- | --- |
| `onStart()` | machine scripts: first `advance`, before entry states; state scripts: each time the state is entered (fresh instance) |
| `onUpdate(dt)` | every `advance`, step 4: machine scripts, then current-state scripts |
| `onPointer({type,x,y})` | step 3, machine scripts only, per queued pointer event, before listeners |
| `onEvent(e)` | step 13, after posing; `e` = the fired event (`name, id, time, int, float, string, animation, audio?, volume?`) |

| `ob` | effect |
| --- | --- |
| `time()` | `elapsed` |
| `input(n)` / `setInput(n, v)` / `fire(n)` | by id or name (§9.5) |
| `emit(name, {int, float, string})` | event by name or id: play its audio; queue `{name, id: event id ?? name, time: elapsed, payload ?? event ?? 0/""}` |
| `bone(n)` | `{x, y, rotation, scaleX, scaleY}` (local pose now) and `worldX, worldY, worldRotation` (last update) or null |
| `setBone(n, props)` | merged into a persistent override applied each frame at step 9 |
| `slot(n, {color, attachment})` | persistent slot override (step 9) |
| `pointer()` | `{x, y, down}` |
| `log(...)` | `log` event |

Overrides persist until the host calls `clearOverrides()`. Changes made in `onEvent` take effect next frame; triggers
fired there survive until the next frame's step 6.

## 12. Float sensitivity and porting traps

- **Time accumulation.** Times are summed in IEEE double exactly as written (`time += dt·speed`, `elapsed += dt`,
  physics `time += dt`, particle `acc`). Do not compute `step·dt`: keys and exit times that fall on a multiple of dt
  depend on the summed value. The `+1e-6` in `floor(x/h + 1e-6)` (physics, particles, sequences) exists for this;
  copy it.
- **JS number semantics.** `%` is `fmod` (sign of the dividend); `Math.round` rounds .5 up; `toFixed`/`toPrecision`
  round exact decimal ties *up* (C `printf` rounds them to even; e.g. `(2.5).toFixed(0)` is `"3"`);
  `String(number)` is the shortest round-trip form (`0.1`, `1e21`, no trailing zeros). Text templates and binary
  float32 decoding depend on these.
- **32-bit integer maths** in the RNG and FNV hash: wrap mod 2³²; the hash runs over UTF-16 code units.
- **float32 storage**: world vertices (including the path-constraint input), uvs and particle buffers are float32;
  everything else is double. Particles accumulate error over hundreds of steps (hence the 1e-2 tolerance).
- **Exact indices**: shape and clipping triangles come from earcut 3.x; a different triangulator fails the suite.
- **Bisection curve** (§4.3): not Newton; 24 iterations; first probe at `s = t`.
- **Rotation values are not normalised**: a full-weight key sets the keyed value (e.g. 370); partial mixes go the
  shortest way round. Sliders, bindings and `ob.bone()` see these raw values.
- **World edits are synced back to local** (`syncApplied`, §3.2); a port that skips it loses constraint results when a
  later constraint rebuilds an ancestor.
- **Stable sorts** (blend entries, transition candidates, gradient stops, constraint order) are required.
- **Hit-test fallback** picks the first bounding box in JS object key order (integer-like names first, then insertion order).

## 13. Playback state (`playback-state.ts`, `saveState` / `restoreState` on the instance, skeleton, animation state and state machine)

`instance.saveState()` returns plain JSON; `instance.restoreState(state)` puts it back into an instance of the same
document, in any runtime, and poses the skeleton from it without advancing. Advancing a restored instance gives the
same samples as the original from that point, except that scripts start again (below). The conformance suite's
`restore` cases (one per state machine, per `tracks` case and for the first animation of each document) hold a snapshot the reference saved
halfway (`at`); a port restores it into a fresh instance, samples at `at` with no advance, then steps on as in the
other cases, applying the actions after `at`. `instance.clone()` is `restoreState(saveState())` on a new instance.

```
{ "format": "openbone-playback", "version": 1,
  "skeleton": { x, y, scaleX, scaleY, skin: id|null, keyedSkin, skinBeforeKeys: id|null, clock, pendingDt,
                particlePending, texts: {slotId: text},
                physics: {constraintId: {origin: [x,y,vx,vy,px,py], tip: [...], lastO: [x,y], lastT: [x,y], time, steps}},
                particles: { steps, frac, bursts: {slotId: n},
                             emitters: {slotId: {attachment: name, cycle, steps, pending, acc, wasEmitting, rng: uint32,
                                                 lastX: number|null, lastY: number|null,
                                                 particles: [[x,y,vx,vy,age,life,size0,size1,rot0,rot1,spin], ...]}} },
                nested?: [{time, animation: id|null}, ...] },     // §7.6, in skeleton.nested order; only if any
  "animationState"?: { defaultMix, defaultMixCurve, tracks: [entry|null], queue: [{track, entry, delay, mix}] },
       entry = {animation: id, loop, time, prevTime, speed, alpha, mixTime, mixDuration, mixCurve, completedLoops,
                additive?: true (written only when set; absent = false), mixingFrom: entry|null}
  "stateMachine"?: { id, started, elapsed, inputs: {inputId: value}, fired: [inputId],
                     layers: [{id, exited, fades: [{state: id|null, time, prevTime, mixTime, mixDuration, curve}]}],
                     pointer: {x, y, down}, hovered: [listenerId], pressed: [listenerId],
                     boneOverrides: {boneId: {...}}, slotOverrides: {slotId: {color?, attachment?}},
                     emitterOverrides: {slotId: bool} } }
```

Exactly one of `animationState` / `stateMachine` is present. Numbers are written at full precision (shortest
round-trip form) and read back exactly. Reading: reject a missing `format`/`skeleton` ("Not an OpenBone playback
state") and any `version` other than 1 ("needs a newer runtime"). Restoring:

- **Skeleton**: placement, `skin` and `skinBeforeKeys` by id (unknown → none), then update the active bones and
  constraints for that skin (§3.3). Physics states replace the current ones. Emitters: for each entry, look the
  `attachment` name up on the slot (§8.1); if it is a particles attachment, create the emitter (seed as in §8.8) and
  set its fields, `rng` as the generator's 32-bit state; otherwise skip it. Other emitters are dropped.
- **Animation state**: rebuild the entries (animations by id) and the queue; no `start` events, no sounds.
- **State machine**: the instance uses the machine with that `id` (switching to it if another runs; a mismatched id
  on `StateMachineInstance.restoreState` is an error). Inputs are set without events (a bool input that owns a bus's
  mute sets that mute). Each layer's fades are rebuilt newest first, a new state instance per fade with its
  `time`/`prevTime`; fades naming an unknown state are dropped; `current` = `fades[0].state` unless `exited`. Pending
  pointer events and queued events are cleared. If `started`: the machine's own scripts are loaded (if not already)
  and `onStart` runs, then each current state's scripts are loaded and their `onStart` runs, in layer order. Then pose
  (§9.1 steps 7–11 with `dt = 0`: setup pose, layers, overrides, inputs to the skeleton, bindings, world transform).
- **Instance**: a state machine snapshot restores the skeleton, then the machine. An animation snapshot stops any
  state machine (keeping its bus mutes), restores the skeleton and the animation state, then poses: setup pose,
  `apply`, world transform.

Not saved: the document, sounds (the host keeps whatever it is playing; restore starts none), scripts' own
variables, and anything recomputed every frame (bone and slot poses, deform, sequence frames, emitter values).

## 14. Root motion (engine integrations: C# `RootMotion`, C++ `RootMotion`)

Optional, for game engines; not part of the conformance output. A root motion object names one bone (default: the
first root bone) and the axes it takes (x, y).

- Each frame, wherever a track entry or a state (each animation of a blend state) is applied, it first records
  `(animation, prevTime, time, loop, weight)` with the entry's or state's total times and its weight: the entry's
  `alpha`, times the fade weight of its link in a cross-fade chain (the oldest link counts 1); for states `alpha`
  times the chain weight, times `t` for the upper animation of a 1D blend.
- An animation that keys the bone's `x` (or `y`) moves it by `D = f(lt) − f(lf) + (kt − kf) × (f(d) − f(0))` for a
  looping animation, where `d` is its duration, `kf = floor(max(0, from) / d)`, `lf = max(0, from) − kf·d` (same for
  `to`) and `f` samples the timeline; once: `f(min(to, d)) − f(min(from, d))`. The frame's movement starts at 0 and
  each record mixes in as `m += (D − m) × min(1, weight)`; animations that don't key the bone leave it alone, and so
  does a `delayed` timeline while both times are before its first key in the same loop.
- `setToSetupPose` closes the frame (adds it to the movement not taken yet); `updateWorldTransform` first sets the
  bone's local `x` / `y` back to its setup values on the axes taken, so the skeleton stays in place.
- `take()` returns the movement not taken yet in the bone's parent space and clears it; `takeInSkeleton` turns it
  into skeleton space through the parent's world matrix (a root bone: the skeleton's `scaleX`, `scaleY`). The engine
  node moves by it (y flipped for y-down engines), through its own transform.
