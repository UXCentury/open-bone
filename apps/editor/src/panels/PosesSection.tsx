import { For, Show } from "solid-js";
import { askConfirm, askText, uniqueName } from "../dialogs.tsx";
import { animationId, apply, doc, mode, selectedBoneIds, time, toast } from "../state.ts";
import { Section } from "./fields.tsx";
import { Icon } from "../icons.tsx";

/**
 * The pose library (left panel): save the selected bones' pose (or every bone's), then click a pose to put it back:
 * as keys at the playhead in Animate mode, or as the setup pose in Setup mode. Alt-click goes halfway.
 */
export function PosesSection() {
  const poses = () => doc().skeleton.poses ?? [];
  const animating = () => mode() === "animate" && !!animationId();
  const fromHere = () => (animating() ? { animation: animationId()!, time: time() } : {});

  const save = async () => {
    const bones = selectedBoneIds();
    const name = await askText({
      title: "Save pose",
      message: bones.length
        ? `Saves the pose of the ${bones.length} selected bone${bones.length === 1 ? "" : "s"}${animating() ? ` at ${time().toFixed(2)}s` : " (setup pose)"}.`
        : `Saves every bone's pose${animating() ? ` at ${time().toFixed(2)}s` : " (setup pose)"}. Select bones first to save only those (a hand, a face).`,
      value: `pose ${poses().length + 1}`,
      confirmLabel: "Save",
      validate: uniqueName(poses().map((p) => p.name), ""),
    });
    if (!name) return;
    apply("savePose", { name, ...(bones.length ? { bones } : {}), ...fromHere() });
  };

  const put = (id: string, name: string, half: boolean) => {
    const r = apply("applyPose", { pose: id, ...fromHere(), ...(half ? { mix: 0.5 } : {}) }) as { changed: number; missingBones?: number } | undefined;
    if (!r) return;
    const where = animating() ? `keyed at ${time().toFixed(2)}s` : "set as the setup pose";
    toast(r.changed ? `“${name}”${half ? " halfway" : ""} ${where}${r.missingBones ? ` · ${r.missingBones} of its bones are gone` : ""}` : `Already in “${name}”`);
  };

  return (
    <Section title="Poses" actions={<button title="Save the selected bones' pose (or every bone's) to the pose library" onClick={() => void save()}><Icon name="add" /></button>}>
      <For each={poses()} fallback={<div class="muted pad">Pose the rig and press + to keep the pose</div>}>
        {(p) => (
          <div
            class="tree-row"
            title={`Click: ${mode() === "animate" ? "key this pose at the playhead" : "make it the setup pose"} · Alt-click: halfway · Double-click: rename`}
            onClick={(e) => put(p.id, p.name, e.altKey)}
            onDblClick={async (e) => {
              e.stopPropagation();
              const name = await askText({ title: "Rename pose", value: p.name, confirmLabel: "Rename", validate: uniqueName(poses().map((x) => x.name), p.name) });
              if (name && name !== p.name) apply("updatePose", { pose: p.id, name });
            }}
          >
            <span class="icon"><Icon name="pose" /></span> {p.name}
            <Show when={Object.keys(p.bones).length !== doc().skeleton.bones.length}>
              <span class="muted" title="Bones in this pose"> {Object.keys(p.bones).length}</span>
            </Show>
            <button
              class="row-del"
              title="Delete"
              onClick={(e) => {
                e.stopPropagation();
                void askConfirm({ title: `Delete pose “${p.name}”?`, message: "Keys made with it stay. You can undo this.", confirmLabel: "Delete", danger: true }).then((ok) => ok && apply("deletePose", { pose: p.id }));
              }}
            >
              <Icon name="trash" />
            </button>
          </div>
        )}
      </For>
    </Section>
  );
}
