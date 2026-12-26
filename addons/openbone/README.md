# OpenBone for Godot

Plays [OpenBone](https://github.com/UXCentury/open-bone) skeletal animations and interactive state machines in Godot
4.4 and later (tested with 4.4 and 4.8). It adds one node, **OpenBoneSprite** (a `Node2D`), as a GDExtension: no editor plugin to enable.

Prebuilt for Windows (x86_64), macOS (universal: Apple Silicon + Intel), Linux (x86_64, arm64) and Android (arm64).
Web and iOS exports aren't supported yet.

## Install

- **Asset Store (Godot 4.7 and later):** in the Godot editor, open the Asset Store, search for *OpenBone* and install it.
- **Asset Library (Godot 4.4–4.6):** in the Godot editor, open the AssetLib tab, search for *OpenBone* and install it.
- **By hand:** download `openbone-godot-<version>.zip` from the
  [releases](https://github.com/UXCentury/open-bone/releases) and unzip it into your project, so that you get
  `res://addons/openbone/openbone.gdextension`.

Restart the editor once after installing so that it loads the extension.

## Use

Export a `.obone` (or binary `.obonb`) file from the OpenBone editor and put it in your project together with its images
(the paths in the file are relative to it).

```gdscript
extends Node2D

func _ready() -> void:
    var sprite := OpenBoneSprite.new()
    sprite.position = Vector2(576, 520)
    add_child(sprite)
    sprite.load("res://characters/knight.obone")
    sprite.play("idle")                       # or: sprite.use_state_machine("knight")
    sprite.animation_event.connect(func(name, time, i, f, s): print("event ", name))
    sprite.state_changed.connect(func(layer, from, to): print(layer, ": ", from, " -> ", to))
```

You can also add an **OpenBoneSprite** node in the scene tree and set *Document*, *Animation* or *State Machine* in the
Inspector.

Main API: `load(path)`, `play(name, loop, track)`, `queue(...)`, `set_track_additive(track, true)` (right after `play`:
the track adds its pose on top of the tracks below, e.g. breathing over a walk) and `set_track_alpha(track, alpha)`, `use_state_machine(name)`, `set_input(name, value)`,
`fire(name)`, `pointer_leave()` (ends hovers; only needed when you call `pointer(type, position)` yourself),
`get_active_state(layer)`, `get_bone_transform(bone)`, `set_text(slot, text)`,
`get_text_font(families, weight)` (the `Font` a text with that font list draws with), `advance(delta)`; properties
`document`, `animation`, `state_machine`, `skin`, `looping`, `playing`, `speed`, `scripts_enabled`, `handle_input`,
`audio_enabled`, `audio_bus`, `root_motion`, `root_motion_bone`, `root_motion_x`, `root_motion_y`,
`root_motion_moves_node`; signals `animation_event`, `audio_command`, `state_changed`, `root_motion_moved`.

### Root motion

Turn on *Root Motion* to move the node by the translation the animations key on a bone (*Root Motion Bone*, empty =
the first root bone) instead of moving the skeleton: a walk cycle then walks the node across the level, and the bone
is held at its setup position. *Root Motion X* / *Y* pick the axes (y is off by default, so a walk's bob stays in the
pose). Loops keep going forward, cross-fades and state machine blends mix the movement like the pose, and node scale
and flips apply. With *Root Motion Moves Node* off the node stays put and only the `root_motion_moved(delta)` signal
(global, per frame) is sent, to drive a `CharacterBody2D` yourself:

```gdscript
sprite.root_motion = true
sprite.root_motion_moves_node = false
sprite.root_motion_moved.connect(func(delta): body.velocity = delta / get_process_delta_time(); body.move_and_slide())
```

## Exporting your game

`.obone` / `.obonb` files aren't Godot resources, so add them to the export: **Project → Export → Resources → Filters to
export non-resource files/folders**: `*.obone, *.obonb`. Images, sounds and fonts referenced by the document are
imported normally and need nothing extra; fonts embedded in the document need no files at all.

Text uses the fonts the document ships first (for each family of a text's font list: the document's font of that
family, closest weight, else an installed font of that name), then Godot's fallback font.

On macOS the libraries aren't notarized. If you unzipped the release by hand and macOS refuses to load them, run
`xattr -dr com.apple.quarantine addons/openbone` in your project folder.

## Licence

MIT. See [LICENSE](LICENSE), which also lists the bundled third-party code (QuickJS, nlohmann/json, godot-cpp; all MIT).
