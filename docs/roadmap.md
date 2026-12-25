# Roadmap

← [Docs](README.md)

A release every week with two or three new things. Each item lists where it lands. Items marked **format** add to
`.obone` (see [format.md](format.md)), so every runtime and the [conformance suite](../conformance) get them in the same
week. Done items move to [CHANGELOG.md](../CHANGELOG.md).

Order within the plan can change with feedback from [issues](https://github.com/UXCentury/open-bone/issues).

## Weekly plan

### Week 1: clipping and focus
- **Inverse clipping** (format): a clipping attachment can hide what is *inside* its shape instead of outside, for
  cut-outs, holes and reveal wipes. Editor toggle, all runtimes, conformance case.
- **Solo and mute**: solo a slot (show only it) or mute a timeline in the dopesheet (skip it in playback) while
  animating. Editor only, not saved in exports.
- **Eyedropper** in the colour picker: pick any colour from the viewport.

### Week 2: smoother timing
- **Eased crossfades** (format, runtime API): a mix can use a curve instead of a straight line, and crossfades between
  animations no longer dip towards the setup pose mid-mix.
- **Last-used curve**: new keys take the curve type you picked last.
- **Zoom to selection, rotate and flip the view**: hotkeys to frame the selection, rotate the viewport, and mirror it to
  check a pose.

### Week 3: many meshes at once
- **Multi-mesh operations**: trace, auto weights, smooth, prune and bind several meshes in one step; paint weights across
  several meshes together.
- **Vertex colours** (format): a colour per mesh vertex, for gradients and soft shading without extra images.

### Week 4: skins and attachments in animations
- **Skin keys** (format): an animation can switch skins at a time, for costume changes and equipment swaps.
- **Onion skin from another animation**: ghost the poses of a second animation, to line up transitions.
- **Attachment fades** (format): fade between two attachments over a few frames instead of a hard switch.

### Week 5: shipping large projects
- **Atlas per skin** (export, runtimes): pack one atlas per skin so a game loads only the skins it shows.
- **Save and restore playback state** (runtime API): save an animation and state machine's exact position and restore it
  later, for save games and network sync.
- **Copy a skeleton with its playback** (runtime API): `clone()` an instance at the same point of its animation, built
  on save and restore. (Squash and stretch that keeps volume was planned here, but IK and physics `volume` already
  shipped.)

### Week 6: draw order and collisions
- **Draw order folders** (format): key the draw order of a group of slots on its own timeline, separate from the rest,
  so layered parts (a hand in front of or behind the body) don't fight over one draw order key.
- **Bounding circles** (format): circle hit areas next to polygon bounding boxes, cheaper to test in games.
- **Motion blur** in image and video exports.

### Week 7: posing tools
- **Mirror a pose or animation**: copy the left side to the right (or swap them) by bone names.
- **Mesh shapes and vertex transforms**: start a mesh from a rectangle, circle or strip; rotate and scale selected
  vertices; add vertices mirrored.
- **Nested skeletons** (format): put a whole skeleton in a slot (a character holding an animated prop), playing its own
  animation.

### Week 8: more places to play
- **Jetpack Compose** view for Android, next to the existing `OpenBoneView`.
- **Runtime version check**: every runtime reports a clear error when a file needs a newer runtime, instead of failing
  part-way.
- **Root motion** in the engine integrations (Unity, Godot): move the game object from the animation's root bone.

### Week 9: layering and editor comfort
- **Additive animation tracks** (runtime API): a track can add its animation's change from the setup pose on top of the
  tracks below it (breathing, a recoil, a head turn), as state-machine layers and sliders already can. All runtimes,
  conformance case.
- **Panel layouts and tidier rows**: save and switch panel layouts; pin rows to the top of the dopesheet; hide unkeyed
  bones; alignment tools for bones and attachments.
- **Weight and skin tools**: strength and brush-shape options for the mesh and weight tools; distance-based auto
  weights; skin sets (groups of skins shown together).

### Week 10: moving over and more engines
- **Binary skeleton import**: open a binary skeleton file from another tool with its atlas, next to the JSON import, so
  a project can move over without a JSON export first.
- **Defold, GameMaker and Cocos Creator** integrations, each checked against the conformance suite.
- **Construct 3** integration.

### Week 11: performance
- **Performance test**: frame time, memory and load time measured in every runtime on Ubuntu, macOS and Windows, on a
  low-end phone and in the browser, and compared per runtime and per system. Results are published, and CI fails when
  a release gets slower.
  - *Many skeletons*: hundreds, then thousands, of the same character on screen, each on its own animation time.
  - *One heavy skeleton*: several hundred bones, dense weighted meshes with deform keys, and long IK, path and physics
    chains together.
  - *Hard drawing*: many clipping masks (nested and inverse), mixed blend modes that break batching, two-colour tint
    and vertex colours, several atlas pages.
  - *Busy playback*: many tracks cross-fading at once, additive tracks, state machines with scripts running every
    frame, particles, live text and sounds.
  - *Large files*: load and parse time for a big project as JSON and as binary, and with one atlas per skin.

### Weeks 12–14: effects
Outlines and glows (the ink line of a cartoon game, a selected or powered-up character) come first and are already in
[CHANGELOG.md](../CHANGELOG.md). Then, a few a week:

- **Hit effects** (state machine, runtime API): *screen shake* with strength and falloff, and *hitstop*: a short freeze
  on impact, with its sound. One action a listener, event or script can start.
- **Screen effects** (format), drawn over the whole artboard, with keyable strength and a state-machine input:
  *vignette* (tint and size), *bloom* on bright parts, *chromatic aberration*, and *depth of field* as a blur per layer.
- **Live motion blur**: streaks behind fast parts while playing (image and video exports already have motion blur).
- **Cartoon shading**: flat colour bands and shadows on a character's pictures, next to the outline.
- **Mixing** (format): *ducking* (a bus turns down while another plays, such as music under a voice), *reverb* per bus
  with room presets, and *Doppler* pitch for sounds that follow a moving bone.
- **Footsteps and other movement sounds**: find foot contacts in an animation and place sound keys there, with small
  random changes in pitch and volume.

Particles (smoke, fire, sparks, rain, magic) are already in OpenBone. Screen effects need an extra drawing pass in each
engine, so an engine may get them later than the web player; a renderer without one draws the file without the effect.

## Testing

After week 11, in this order:

1. **Production test**: build and run every engine integration on real machines, not only in CI (Unreal, Unity, Godot,
   MonoGame, libGDX, Android, iOS and macOS, Flutter, SDL3, SDL2, SFML, GLFW, Cocos2d-x, the web engines, and the week 10
   engines: Defold, GameMaker, Cocos Creator and Construct 3), and fix what breaks. Every engine that runs on a Mac is
   tested on a Mac too, not only on Linux and Windows.
2. **Performance run**: the week 11 performance test, run in full on Ubuntu, macOS and Windows, with the results
   compared across the three systems.

## Later

Collected and not scheduled yet:

- Editor: fit a sprite sequence to a duration; snap to whole and half numbers; type to search the animation list; tint
  several slots at once.
- Export: name patterns for exported PNG/JPEG sequences; confirm before overwriting exports; export several skins as
  separate images or videos.
- Runtimes and engines: copy a skeleton and its playback state; a Ren'Py integration; WeChat mini-games;
  offscreen rendering into your own Metal/GL textures; Godot nodes that draw parts of a skeleton separately.

Already in OpenBone and not listed above: sliders, transform constraints with mapping and clamping, a problems panel,
maths in number fields, rulers and guides, lasso selection, linked meshes, physics wind and gravity, markers, motion
paths, onion skin, the graph editor, retargeting, baking constraints, a self-contained web page export and the
`<openbone-player>` element.
