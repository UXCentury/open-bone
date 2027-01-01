## 0.7.0

- Two-bone IK reaches its target when a bone of the arm or its parent is stretched, squashed or sheared.
- Timelines can start at their first key; until then the setup pose, or a lower track, shows.
- Transform constraint mixes below 0 work in world space too.
- Plays files with the new inherit mode `noRotationStretch` and with deform keys that hold an offset per bone. Older
  versions refuse these files with a clear message.

## 0.6.3

- No changes to the plugin; released with the other OpenBone packages.

## 0.6.2

- Buttons no longer stay in their hover state after a tap, and hovers end when the mouse leaves the view.
- A touch the system cancels (a system gesture, a scrolling parent) no longer leaves a button pressed.

## 0.6.1

- No changes to the plugin; released with the other OpenBone packages.

## 0.6.0

- Draws outlines and glows around a whole character or a group of its parts (files that use the new `outline`
  attachment).
- Two-colour tint shows the right colours with Flutter's Impeller renderer; tinted parts came out too bright.
- Faster playback: bones are looked up once instead of every frame, and script calls are compiled once.

## 0.5.0

- Plays everything new in OpenBone 0.5.0: inverse clipping masks, eased and interrupted cross-fades, vertex colours,
  skin keys and skin sets, attachment fades, draw order folders, bounding circles, nested skeletons and additive tracks.
- `OpenBoneInstance`: `saveState()` / `restoreState()` / `clone()`, `play(..., mix:)`, `setTrackAdditive` and
  `setTrackAlpha`; `OpenBoneDocument.skinSets`. A file that needs a newer runtime names the features it needs.

## 0.4.21

- Android Gradle Plugin 9.3.1; iOS 15 and macOS 12 minimums (matching Flutter); flutter_soloud 5.6.
- QuickJS-ng 0.18.0 (from 0.10.1) for scripts. Script limits (time per call, memory) work as before.
- Tested with Flutter 3.50.

## 0.4.20

- No changes to the Flutter plugin; released with OpenBone 0.4.20 (editor fixes: grid mesh keeping its picture, and Animate opening with a timeline), so every package keeps the same version.

## 0.4.19

- No changes to the Flutter plugin; released with OpenBone 0.4.19 (AutoRig, and importing skeletons from other 2D animation tools, in the editor, MCP and CLI), so every package keeps the same version.

## 0.4.18

- No changes to the Flutter plugin; released with OpenBone 0.4.18 (an editor fix for sprite sequence thumbnails), so every package keeps the same version.

## 0.4.17

- No changes to the Flutter plugin; released with OpenBone 0.4.17 (new icons in the editor and on the website), so every package keeps the same version.

## 0.4.16

- Additive state machine layers (`blend: "add"`): a layer's bone changes from the setup pose add on top of the layers before it. Files without it play exactly as before.

## 0.4.15

- No changes to the Flutter plugin; released with OpenBone 0.4.15 (timeline markers, close the loop, offset chain, crop, motion paths, typed vertex positions, lasso and clean-up for captured motion in the editor and MCP), so every package keeps the same version.

## 0.4.14

- No changes to the Flutter plugin; released with OpenBone 0.4.14 (Animate from video in the editor and MCP), so every package keeps the same version.

## 0.4.13

- No changes to the Flutter plugin; released with OpenBone 0.4.13 (MCP: tools with bezier curves or particle ranges load in clients that check tool schemas strictly, such as the Claude API), so every package keeps the same version.

## 0.4.12

- Draws pixel art without smoothing when the document sets `textureFilter: "nearest"`, and applies the atlas's own filter and wrap settings. Released with OpenBone 0.4.12 (pixel art option and a pixel grid in the editor).

## 0.4.11

- Plays transform constraint property mappings and volume-preserving stretch (IK and physics `volume`), through the shared C++ runtime. Released with OpenBone 0.4.11 (transform property mapping and volume-preserving stretch in the format, constraint baking, a Problems panel and editor fixes).

## 0.4.10

- No changes to the Flutter plugin; released with OpenBone 0.4.10 (desktop app: projects opened through MCP are listed in Open recent), so every package keeps the same version.

## 0.4.9

- No changes to the Flutter plugin; released with OpenBone 0.4.9 (desktop app: a project's art stays after connecting to MCP; a new slot game example), so every package keeps the same version.

## 0.4.8

- No changes to the Flutter plugin; released with OpenBone 0.4.8 (desktop app: binary exports save again), so every package keeps the same version.

## 0.4.7

- No changes to the Flutter plugin; released with OpenBone 0.4.7 (desktop app: Open recent, art after a restart), so every package keeps the same version.

## 0.4.6

- No changes to the Flutter plugin; released with OpenBone 0.4.6 (editor: live view of MCP agent edits), so every package keeps the same version.

## 0.4.5

- No changes to the Flutter plugin; released with OpenBone 0.4.5 (editor and desktop app fixes), so every package keeps the same version.

## 0.4.4

- No changes to the Flutter plugin; released with OpenBone 0.4.4 (editor fixes), so every package keeps the same version.

## 0.4.3

- No changes to the Flutter plugin; released with OpenBone 0.4.3 (editor and desktop app fixes), so every package keeps the same version.

## 0.4.2

- Document fonts: fonts a document carries (embedded or beside it) are loaded with `FontLoader` and used for their
  families before installed fonts, at the weight closest to each text's; `OpenBoneDocument.fonts` lists them.
- Text passes the document's whole font list (`fontFamily` + `fontFamilyFallback`), not only its first family.
- The C++ runtime underneath: `ob_font_asset`, `ob_document_font_count` and `ob_document_font` in the C API.

## 0.4.1

- No changes to the Flutter plugin; released with OpenBone 0.4.1 (web player fixes), so every package keeps the same version.

## 0.4.0

- Mute a sound bus from your app: `OpenBoneInstance.setBusMuted("music", muted: true)` (or `null` to toggle, and
  `isBusMuted`), the same as a mute button inside the artboard.
- Bool inputs can own a bus's mute (`mutes` in the file): setting such an input, e.g. `setInput("musicOff", true)`,
  mutes that bus. The Windswept example's music and sound-effect inputs work this way.
- The C++ runtime underneath: `ob_instance_set_bus_muted` and `ob_instance_bus_muted` in the C API.

## 0.3.0

- Mute buttons: the `setMute` listener action reaches Flutter as an `OpenBoneAudioType.mix` command (`bus`, `muted`);
  the built-in flutter_soloud player applies it to playing and later sounds.
- The C++ runtime underneath: the new audio `mix` command (`OB_AUDIO_MIX`, with a `muted` field) in the C API.
- Example app: the Windswept scene (state machine, buttons, lip-synced voice, music and ambience), on desktop and
  Android.

## 0.2.0

* First release on pub.dev. The package bundles the OpenBone C++ runtime (`cpp/`) with nlohmann/json and QuickJS
  (quickjs-ng 0.10.1), so document scripts work on every platform without a download.
* Flutter FFI plugin over the OpenBone C++ runtime's C API: `OpenBoneDocument`, `OpenBoneInstance`, `OpenBoneWidget`,
  `OpenBoneController`, sound through flutter_soloud; passes all 82 conformance cases. See the repository
  [CHANGELOG](https://github.com/UXCentury/open-bone/blob/main/CHANGELOG.md).
