# Aster: Nova Strike, an anime fighter example

![Idle, the combo, the Nova Strike and the turnaround](aster-preview.gif)

Aster is an original anime martial artist with steel gauntlets and greaves, built as a 2D skeleton with the same
operations the editor and the MCP server use. Her art, voice lines, sound effects, battle theme and the
finisher explosion (a generated video cut into frames) come from ElevenLabs ([licence](../assets/eleven/LICENSE.md)).
The blue flame aura, the impacts, the lightning and the kick's blade arc are hand-drawn effect animations made with
[OpenSpriteLab](https://github.com/UXCentury/open-sprite-lab) ([`openspritelab/`](openspritelab/README.md)); the
remaining glows, rings and streaks are drawn by `make-fx.py`.

Open it from the editor's **Menu → Examples…** (*Aster: Nova Strike*) and press **Play**. Click **ATTACK**,
**NOVA STRIKE** or **TURN** on the canvas, or click Aster to attack. **MUSIC** turns the battle theme off and on.

## Moves

| State | What happens |
|---|---|
| `idle` | A light fighting bounce with breathing. The ponytail, skirt panels and sash tails swing with physics, and a faint blue flame aura flickers behind her. |
| `combo` | Jab ("Ha!"), cross ("Hah!") and a high kick ("Hyah!"). Each hit pauses for a few frames (hit stop) and plays a hand-drawn impact, a glint and sparks where the fist or boot lands. Speed streaks trail the punches, a crescent and a blade arc follow the kick, and the stage shakes. |
| `special` | **Nova Strike.** "Nova…": she crouches and gathers light between her palms while lightning crackles round them, the stage darkens, the flame aura flares and her hair and sash lift. "…Strike!": she pushes both palms forward and fires an orb across the stage. It explodes (the video explosion) in a screen flash, shockwave rings and a shower of sparks. "Too slow!" |
| `turnaround` | She stands and turns on the spot: three-quarter, side, back, the other side, front, three-quarter and back to the fighting stance. A swirl and sparkles circle her feet, an afterimage flashes at each turn, and she ends with "Ready when you are." |

The state machine `fighter` has three triggers: `attack`, `special` and `turn`, and a `musicOff` bool that mutes the
music bus. Every move returns to `idle`. A second layer, `music`, has one state that loops the battle theme.
You can also fire `special` during the combo's recovery to cancel straight into the Nova Strike.

## How it is built

| Part | How |
|---|---|
| Body | 13 painted parts in three-quarter view (head, ponytail, torso, skirt, sash, pauldron, upper arm, forearm, fist, open palm, thigh, shin, boot). The far arm and leg reuse the near ones with a darker tint. The legs use IK with targets at the ankles. |
| Meshes | The torso, ponytail, skirt, sash and thighs are traced meshes weighted to their bones, so they bend. |
| Physics | Physics constraints on the four ponytail bones, the three skirt panels and the three sash bones. The Nova Strike keys their gravity and wind to lift them in the energy and blow them back on the release. |
| Turnaround | The `view` slot holds the front, three-quarter, side and back drawings (and mirrored copies). The turnaround swaps them with attachment keys while it hides the rig, squeezes `view` at each swap and shows the previous drawing on an additive `view-ghost` slot. |
| Effects | Additive slots. Sequences: the aura (three OpenSpriteLab flame loops behind her, one in front), the impact, lightning and blade arc (their frame is keyed, so they restart on every hit) and the 41-frame video explosion. Sprites: slash, streak, glint, orb, flash, rings and the floor swirl. Particle emitters: aura motes, charge motes drawn inwards, hit sparks, the orb trail, the explosion sparks and the turnaround sparkles. A white rectangle on `screen-flash` makes the finisher flash, and `dim` darkens the stage. |
| Sound | Swing, hit, heavy hit (the kick), charge, blast and turn are event sounds (`set_event_sound`). The voice lines and the crackle are audio keys. The battle theme is a looping sound on the music bus, started by the `theme` state (`set_state_sound`). |
| Buttons | Four shapes with text and bounding boxes. Their click listeners fire the triggers or toggle `musicOff`, and a bounding box on the torso fires `attack`. |

## Rebuilding it

`aster.obone` is made by the build script:

```bash
pnpm tsx examples/aster/build-aster.ts
```

`build-aster.ts` lays out the rig from anchor points read off the parts sheet. `build-aster-anims.ts` writes the
poses, effects, sounds and state machine. Arm poses are given as world angles, so a pose reads like a drawing ("jab
arm straight out at 0°"). Hit effects are placed where the fist or boot actually is at that frame, read back from the
runtime.
