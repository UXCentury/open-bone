import { animationDuration, type Attachment, type TransformChannel, type TransformMapping, TRANSFORM_CHANNELS, attachmentOwner, constraintOrder, INHERIT_MODES, type BindingTarget, type BoneProperty, type ClippingAttachment, type OutlineAttachment, CONSTRAINT_PROPERTIES, defaultSkin, descendantIds, estimateTextBox, getAttachment, type SequenceAttachment, shapeOutline, type SkinData, slotAttachments, splitFontFamilies, templateInputs } from "@openbone/core";
import { pickNestedSkeleton } from "../nested-ui.ts";
import { gridRegion, retraceMesh, traceRegion } from "../mesh-trace.ts";
import { lastBackground, setBackground } from "../background.ts";
import { reorderSlot } from "../visibility.ts";
import { kbd, tip } from "../shortcuts/index.ts";
import { For, Match, Show, Switch, createSignal } from "solid-js";
import { commitBone, keyBoneInherit, keyBoneProperty, keyConstraint, keyFolderOrder, keySlot } from "../edit.ts";
import { imageFor } from "../images.ts";
import { activeSkin, activeSkinSet, apply, autoReach, currentAnimation, doc, mode, selectedBoneIds, selectedSlotIds, selection, setSelection, setTool, shownSkinId, skinArg, store, time, transaction } from "../state.ts";
import { AutoReachField, MultiMeshTools, VertexColorTools } from "./MeshTools.tsx";
import { askConfirm, askForm, confirmDelete } from "../dialogs.tsx";
import { deleteAttachmentAsk, deleteBoneAsk, deleteConstraintAsk, deleteSlotAsk } from "../destructive.ts";
import { ColorField, NumberField, Section, SelectField, TextField } from "./fields.tsx";
import { evalNumberExpr } from "../expr.ts";
import { AudioAssetInspector, BusInspector, SoundInspector } from "./AudioPanel.tsx";
import { FontInspector, pickFonts } from "./FontsPanel.tsx";
import { SequenceEditor } from "./SequenceEditor.tsx";
import { PRESET_NAMES, ParticlesEditor } from "./ParticlesInspector.tsx";
import { presetSettings, userPresetNames } from "../particle-presets.ts";
import { BindingList } from "./Bindings.tsx";
import { BoundingBoxTools, PathKnotWeights } from "../tools/PenInspector.tsx";
import { CONSTRAINT_ICON, Icon, type IconName } from "../icons.tsx";
import { ALIGN_LABEL, type AlignHow, alignBones, alignParts } from "../align.ts";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;

/** Align / distribute buttons for several selected bones or parts. */
function AlignSection(p: { kind: "bone" | "slot"; count: number }) {
  const run = (how: AlignHow) => (p.kind === "bone" ? alignBones(how) : alignParts(how));
  const btn = (how: AlignHow, icon: IconName) => (
    <button title={`${ALIGN_LABEL[how]} (${p.count} ${p.kind === "bone" ? "bones, by their origins" : "parts, by what they draw"})`} onClick={() => run(how)}>
      <Icon name={icon} />
    </button>
  );
  return (
    <Section title={`Align ${p.count} ${p.kind === "bone" ? "bones" : "parts"}`}>
      <div class="btn-row">
        {btn("left", "alignLeft")}
        {btn("centerX", "alignCenterX")}
        {btn("right", "alignRight")}
        {btn("distributeX", "distributeX")}
      </div>
      <div class="btn-row">
        {btn("top", "alignTop")}
        {btn("centerY", "alignCenterY")}
        {btn("bottom", "alignBottom")}
        {btn("distributeY", "distributeY")}
      </div>
    </Section>
  );
}

function isKeyed(target: string, id: string, property: string) {
  const a = currentAnimation();
  const tl = a?.timelines.find((t) => t.target === target && t.id === id && t.property === property);
  return !!tl?.keys.some((k) => near(k.time, time()));
}

function BoneInspector(p: { id: string }) {
  const bone = () => doc().skeleton.bones.find((b) => b.id === p.id);
  const [ikTarget, setIkTarget] = createSignal("");
  const animate = () => mode() === "animate";
  const field = (label: string, prop: BoneProperty, step = 1) => (
    <NumberField
      label={label}
      step={step}
      value={bone()![prop]}
      onCommit={(v) => commitBone(p.id, { [prop]: v })}
      onKey={animate() ? () => keyBoneProperty(p.id, prop, bone()![prop]) : undefined}
      keyed={animate() && isKeyed("bone", p.id, prop)}
    />
  );
  return (
    <Show when={bone()}>
      <Show when={selectedBoneIds().length > 1}>
        <AlignSection kind="bone" count={selectedBoneIds().length} />
      </Show>
      <Section title="Bone">
        <TextField label="Name" value={bone()!.name} onCommit={(v) => apply("updateBone", { bone: p.id, name: v })} />
        <SelectField
          label="Parent"
          value={bone()!.parent ?? ""}
          options={[{ value: "", label: "(none)" }, ...doc().skeleton.bones.filter((b) => b.id !== p.id).map((b) => ({ value: b.id, label: b.name }))]}
          onCommit={(v) => apply("updateBone", { bone: p.id, parent: v || null })}
        />
        <Show when={animate()}>
          <div class="hint">Animate mode: edits set keys at {time().toFixed(2)}s{currentAnimation() ? ` in “${currentAnimation()!.name}”` : ""}. Values shown are setup values.</div>
        </Show>
        {field("Rotation", "rotation")}
        {field("X", "x")}
        {field("Y", "y")}
        {field("Scale X", "scaleX", 0.01)}
        {field("Scale Y", "scaleY", 0.01)}
        {field("Shear X", "shearX")}
        {field("Shear Y", "shearY")}
        <NumberField label="Length" value={bone()!.length} onCommit={(v) => apply("updateBone", { bone: p.id, length: Math.max(0, v) })} />
        <SelectField
          label="Inherit"
          value={bone()!.inherit}
          options={INHERIT_MODES.map((v) => ({ value: v, label: v }))}
          onCommit={(v) => (animate() ? keyBoneInherit(p.id, v) : apply("updateBone", { bone: p.id, inherit: v }))}
          onKey={animate() ? () => keyBoneInherit(p.id, bone()!.inherit) : undefined}
          keyed={animate() && isKeyed("bone", p.id, "inherit")}
        />
        <SkinMembership kind="bones" id={p.id} />
        <div class="btn-row">
          <button
            onClick={() => {
              const r = apply("addBone", { parent: p.id, x: bone()!.length || 50, length: 50 }) as { id: string } | undefined;
              if (r) setSelection({ kind: "bone", id: r.id });
            }}
          >
            <Icon name="add" /> Child bone
          </button>
          <button
            onClick={() => {
              const r = apply("addSlot", { bone: p.id }) as { id: string } | undefined;
              if (r) setSelection({ kind: "slot", id: r.id });
            }}
          >
            <Icon name="add" /> Slot
          </button>
          <button class="danger" onClick={() => void deleteBoneAsk(p.id)}>
            Delete
          </button>
        </div>
      </Section>
      <Section title="Constraints">
        <div class="field">
          <span>Target bone</span>
          <select value={ikTarget()} onChange={(e) => setIkTarget(e.currentTarget.value)}>
            <option value="" selected={!(ikTarget())}>choose bone…</option>
            <For each={doc().skeleton.bones.filter((b) => b.id !== p.id)}>{(b) => <option value={b.id} selected={b.id === (ikTarget())}>{b.name}</option>}</For>
          </select>
        </div>
        <div class="btn-row">
          <button disabled={!ikTarget()} onClick={() => addAndSelect("ik", "addIkConstraint", { bones: [p.id], target: ikTarget() })}>
            1-bone IK
          </button>
          <button
            disabled={!ikTarget() || !bone()!.parent}
            title="Uses this bone and its parent"
            onClick={() => addAndSelect("ik", "addIkConstraint", { bones: [bone()!.parent!, p.id], target: ikTarget() })}
          >
            2-bone IK (with parent)
          </button>
        </div>
        <div class="btn-row">
          <button
            disabled={!ikTarget()}
            title="This bone copies the target bone's world rotation and position"
            onClick={() => addAndSelect("transform", "addTransformConstraint", { bones: [p.id], target: ikTarget(), name: `${bone()!.name}-copy` })}
          >
            Copy transform
          </button>
          <button title="Spring secondary motion on this bone" onClick={() => addAndSelect("physics", "addPhysicsConstraint", { bone: p.id })}>
            <Icon name="add" /> Physics
          </button>
          <button
            disabled={descendantIds(doc(), p.id).size < 2}
            title="Physics on this bone and every bone below it (hair, cloth, tails)"
            onClick={() =>
              transaction("physics chain", () => {
                for (const b of doc().skeleton.bones) if (descendantIds(doc(), p.id).has(b.id)) store.apply("addPhysicsConstraint", { bone: b.id });
              })
            }
          >
            <Icon name="add" /> Physics chain
          </button>
          <button
            disabled={!doc().animations.length}
            title={doc().animations.length ? "Slider: this bone's rotation scrubs an animation (e.g. a corrective or shadow animation)" : "Create an animation first"}
            onClick={() => {
              const anim = doc().animations[0];
              const r = apply("addSlider", { animation: anim.id, bone: p.id, property: "rotation", from: 0, to: 90 }) as { id: string } | undefined;
              if (r) setSelection({ kind: "slider", id: r.id });
            }}
          >
            <Icon name="add" /> Slider
          </button>
        </div>
        <For each={constraintsOf(p.id)}>
          {(c) => (
            <div class="tree-row" onClick={() => setSelection({ kind: c.kind, id: c.id } as never)}>
              <span class="icon"><Icon name={CONSTRAINT_ICON[c.kind]} /></span> {c.name} <span class="muted">{c.kind}</span>
            </div>
          )}
        </For>
      </Section>
    </Show>
  );
}

function SkinControls(p: { slotId: string; att: Attachment; owner: SkinData }) {
  const skins = () => doc().skeleton.skins;
  const isDefault = () => p.owner.id === skins()[0].id;
  const overrides = () => !isDefault() && !!skins()[0].attachments[p.slotId]?.[p.att.name];
  const others = () => skins().filter((k) => k.id !== p.owner.id);
  const [target, setTarget] = createSignal("");
  const targetSkin = () => others().find((k) => k.id === target()) ?? others()[0];
  const copy = async (move: boolean) => {
    const to = targetSkin();
    if (!to) return;
    if (
      to.attachments[p.slotId]?.[p.att.name] &&
      !(await askConfirm({ title: `Replace “${p.att.name}” in “${to.name}”?`, message: "That skin already has an attachment with this name on this slot.", confirmLabel: "Replace", danger: true }))
    )
      return;
    transaction(move ? "move attachment to skin" : "copy attachment to skin", () => {
      store.apply("copyAttachment", { slot: p.slotId, attachment: p.att.name, fromSkin: p.owner.id, toSkin: to.id });
      if (move) store.apply("deleteAttachment", { slot: p.slotId, attachment: p.att.name, skin: p.owner.id });
    });
  };
  return (
    <>
      <div class="field">
        <span>Skin</span>
        <span class="skin-row">
          <b>{p.owner.name}</b>
          <Show when={overrides()}>
            <span class="muted">overrides default</span>
          </Show>
        </span>
      </div>
      <Show when={isDefault() && activeSkin()}>
        <button
          title="Copy this attachment into the active skin so the outfit can change it without affecting other skins"
          onClick={() => apply("copyAttachment", { slot: p.slotId, attachment: p.att.name, toSkin: activeSkin()!.id })}
        >
          Override in “{activeSkin()!.name}”
        </button>
      </Show>
      <Show when={overrides()}>
        <button title="Delete this skin's version and show the default skin's again" onClick={() => void deleteAttachmentAsk(p.slotId, p.att.name, p.owner.id, "Revert")}>
          Revert to default
        </button>
      </Show>
      <Show when={others().length > 0}>
        <div class="field">
          <span>To skin</span>
          <select value={targetSkin()?.id ?? ""} onChange={(e) => setTarget(e.currentTarget.value)}>
            <For each={others()}>{(k) => <option value={k.id}>{k.name}</option>}</For>
          </select>
        </div>
        <div class="btn-row">
          <button onClick={() => copy(false)}>Copy</button>
          <button onClick={() => copy(true)}>Move</button>
        </div>
      </Show>
    </>
  );
}

type ConstraintKind = "ik" | "transform" | "path" | "physics";
const UPDATE_OP: Record<ConstraintKind, string> = {
  ik: "updateIkConstraint",
  transform: "updateTransformConstraint",
  path: "updatePathConstraint",
  physics: "updatePhysicsConstraint",
};

function addAndSelect(kind: ConstraintKind, op: string, args: Record<string, unknown>) {
  const r = apply(op, args) as { id: string } | undefined;
  if (r) setSelection({ kind, id: r.id });
}

/** Constraints that move or target a bone. */
function constraintsOf(boneId: string): { kind: ConstraintKind; id: string; name: string }[] {
  const sk = doc().skeleton;
  const slotBone = (id: string) => sk.slots.find((s) => s.id === id)?.bone;
  return [
    ...sk.ik.filter((c) => c.bones.includes(boneId) || c.target === boneId).map((c) => ({ kind: "ik" as const, ...c })),
    ...sk.transform.filter((c) => c.bones.includes(boneId) || c.target === boneId).map((c) => ({ kind: "transform" as const, ...c })),
    ...sk.path.filter((c) => c.bones.includes(boneId) || slotBone(c.target) === boneId).map((c) => ({ kind: "path" as const, ...c })),
    ...sk.physics.filter((c) => c.bone === boneId).map((c) => ({ kind: "physics" as const, ...c })),
  ];
}

/**
 * Numeric constraint field. In Animate mode keyable fields set keys at the current time
 * (the value shown is the setup value, as for bones); other fields always edit the setup.
 */
function CNumber(p: {
  kind: ConstraintKind;
  id: string;
  prop: string;
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
}) {
  const keyable = () => mode() === "animate" && (CONSTRAINT_PROPERTIES[p.kind] as string[]).includes(p.prop);
  const fix = (v: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v));
  return (
    <NumberField
      label={p.label}
      step={p.step}
      value={p.value}
      onCommit={(v) => (keyable() ? keyConstraint(p.kind, p.id, p.prop, fix(v)) : apply(UPDATE_OP[p.kind], { constraint: p.id, [p.prop]: fix(v) }))}
      onKey={keyable() ? () => keyConstraint(p.kind, p.id, p.prop, p.value) : undefined}
      keyed={keyable() && isKeyed(p.kind, p.id, p.prop)}
    />
  );
}

function Check(p: { label: string; checked: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <label class="field" title={p.title}>
      <span>{p.label}</span>
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.currentTarget.checked)} />
    </label>
  );
}

/** An IK on/off setting: a checkbox in Setup mode; in Animate mode it sets a stepped key (◆), like Spine's IK keys. */
function IkSwitch(p: { id: string; prop: "bend" | "stretch" | "compress"; label: string; title?: string; checked: boolean; onSetup: (v: boolean) => void; on?: number; off?: number }) {
  const animate = () => mode() === "animate";
  const value = (v: boolean) => (v ? (p.on ?? 1) : (p.off ?? 0));
  return (
    <label class="field" title={p.title}>
      <span>{p.label}</span>
      <input type="checkbox" checked={p.checked} onChange={(e) => (animate() ? keyConstraint("ik", p.id, p.prop, value(e.currentTarget.checked)) : p.onSetup(e.currentTarget.checked))} />
      <Show when={animate()}>
        <button class="key-btn" classList={{ keyed: isKeyed("ik", p.id, p.prop) }} title={`Key ${p.label} at this time (stepped)`} onClick={(e) => (e.preventDefault(), keyConstraint("ik", p.id, p.prop, value(p.checked)))}>
          <Icon name="key" size={12} />
        </button>
      </Show>
    </label>
  );
}

function AnimateHint() {
  return (
    <Show when={mode() === "animate"}>
      <div class="hint">Animate mode: <Icon name="key" size={11} /> fields set keys at {time().toFixed(2)}s. Values shown are setup values.</div>
    </Show>
  );
}

function BindBones(p: { slotId: string; attachment: string; skin?: string }) {
  const [weightBones, setWeightBones] = createSignal<string[]>([]);
  return (
    <>
      <div class="field col">
        <span>Bind to bones</span>
        <select multiple size={5} onChange={(e) => setWeightBones(Array.from(e.currentTarget.selectedOptions).map((o) => o.value))}>
          <For each={doc().skeleton.bones}>{(b) => <option value={b.id}>{b.name}</option>}</For>
        </select>
      </div>
      <button disabled={weightBones().length === 0} onClick={() => apply("autoWeights", { slot: p.slotId, attachment: p.attachment, skin: p.skin, bones: weightBones(), maxInfluences: 2, ...(autoReach() > 0 ? { maxDistance: autoReach() } : {}) })}>
        Auto weights
      </button>
      <AutoReachField />
    </>
  );
}

function PathAttachmentEditor(p: { slotId: string; att: Extract<Attachment, { type: "path" }>; owner: SkinData }) {
  const set = (props: Record<string, unknown>) => apply("updateAttachment", { slot: p.slotId, attachment: p.att.name, skin: p.owner.id, props });
  const [chain, setChain] = createSignal<string[]>([]);
  const slotBone = () => doc().skeleton.slots.find((s) => s.id === p.slotId)?.bone;
  return (
    <>
      <div class="hint">
        {p.att.vertices.length / 6} knots · {p.att.weights ? "weighted (bend it by moving its bones)" : "unweighted (follows slot bone)"}. Draw and edit knots with the{" "}
        <button class="link" onClick={() => setTool("pen")}>Pen tool ({kbd("tool.pen")})</button>.
      </div>
      <Check label="Closed" checked={p.att.closed} onChange={(v) => set({ closed: v })} />
      <ColorField label="Color" value={p.att.color} onCommit={(v) => set({ color: v })} />
      <PathKnotWeights slotId={p.slotId} name={p.att.name} />
      <div class="field col">
        <span>Bones to place along the path (parent first)</span>
        <select multiple size={5} onChange={(e) => setChain(Array.from(e.currentTarget.selectedOptions).map((o) => o.value))}>
          <For each={doc().skeleton.bones.filter((b) => b.id !== slotBone())}>{(b) => <option value={b.id}>{b.name}</option>}</For>
        </select>
      </div>
      <button disabled={chain().length === 0} onClick={() => addAndSelect("path", "addPathConstraint", { bones: chain(), target: p.slotId })}>
        Add path constraint
      </button>
    </>
  );
}

function AttachmentEditor(p: { slotId: string; att: Attachment; owner: SkinData }) {
  const set = (props: Record<string, unknown>) => apply("updateAttachment", { slot: p.slotId, attachment: p.att.name, skin: p.owner.id, props });
  return (
    <Section title={`Attachment · ${p.att.type}`}>
      <TextField label="Name" value={p.att.name} onCommit={(v) => set({ name: v })} />
      <SkinControls slotId={p.slotId} att={p.att} owner={p.owner} />
      <Switch>
        <Match when={p.att.type === "region" || p.att.type === "sequence" || p.att.type === "shape" || p.att.type === "point" || p.att.type === "text"}>
          <NumberField label="X" value={(p.att as { x: number }).x} onCommit={(v) => set({ x: v })} />
          <NumberField label="Y" value={(p.att as { y: number }).y} onCommit={(v) => set({ y: v })} />
          <NumberField label="Rotation" value={(p.att as { rotation: number }).rotation} onCommit={(v) => set({ rotation: v })} />
        </Match>
      </Switch>
      <Switch>
        <Match when={p.att.type === "region" && p.att}>
          {(_a) => {
            // Read through props so the fields follow selection changes and undo.
            const r = () => p.att as Extract<Attachment, { type: "region" }>;
            return (
              <>
                <NumberField label="Width" value={r().width} onCommit={(v) => set({ width: v })} />
                <NumberField label="Height" value={r().height} onCommit={(v) => set({ height: v })} />
                <NumberField label="Scale X" step={0.01} value={r().scaleX} onCommit={(v) => set({ scaleX: v })} />
                <NumberField label="Scale Y" step={0.01} value={r().scaleY} onCommit={(v) => set({ scaleY: v })} />
                <NumberField label="Skew X" step={1} value={r().skewX ?? 0} onCommit={(v) => set({ skewX: v })} />
                <NumberField label="Skew Y" step={1} value={r().skewY ?? 0} onCommit={(v) => set({ skewY: v })} />
                <ColorField label="Tint" value={r().color} onCommit={(v) => set({ color: v })} />
                <div class="btn-row">
                  <button title="Replace with a mesh that hugs the image's visible pixels (automatic outline)" onClick={() => void traceRegion(p.slotId, p.owner.id, r())}>
                    Trace mesh…
                  </button>
                  <button
                    title="Replace with a deformable 4×4 grid mesh using the same image"
                    onClick={() => gridRegion(p.slotId, p.owner.id, r())}
                  >
                    Grid mesh (4×4)
                  </button>
                </div>
              </>
            );
          }}
        </Match>
        <Match when={p.att.type === "shape" && p.att}>
          {(_a) => {
            // Read through props so the fields follow selection changes and undo.
            const s = () => p.att as Extract<Attachment, { type: "shape" }>;
            return (
              <>
                <SelectField label="Shape" value={s().shape} options={["rect", "ellipse", "polygon"].map((v) => ({ value: v, label: v }))} onCommit={(v) => set({ shape: v })} />
                <NumberField label="Width" value={s().width} onCommit={(v) => set({ width: v })} />
                <NumberField label="Height" value={s().height} onCommit={(v) => set({ height: v })} />
                <Show when={s().shape === "rect"}>
                  <NumberField label="Radius" value={s().radius} onCommit={(v) => set({ radius: v })} />
                </Show>
                <ColorField label="Fill" value={s().fill} onCommit={(v) => set({ fill: v })} />
                <ColorField label="Stroke" value={s().stroke ?? "#000000"} onCommit={(v) => set({ stroke: v, strokeWidth: s().strokeWidth || 2 })} />
                <NumberField label="Stroke W" value={s().strokeWidth ?? 0} onCommit={(v) => set({ strokeWidth: v })} />
              </>
            );
          }}
        </Match>
        <Match when={p.att.type === "text" && p.att}>
          {(_a) => <TextAttachmentEditor att={() => p.att as Extract<Attachment, { type: "text" }>} set={set} />}
        </Match>
        <Match when={p.att.type === "mesh" && p.att}>
          {(_a) => {
            // Read through props (follows selection and undo) and doc() (in-place edits keep the same object).
            const m = () => (doc(), p.att as Extract<Attachment, { type: "mesh" }>);
            return (
              <>
                <div class="hint">
                  {m().vertices.length / 2} vertices · {m().triangles.length / 3} triangles · {m().weights ? "weighted" : "unweighted (follows slot bone)"}
                </div>
                <Show
                  when={m().linked}
                  fallback={
                    <button title="Add a linked mesh: same vertices, triangles and weights with another image (e.g. this sleeve in another outfit). Edit this mesh and it follows." onClick={() => void newLinkedMesh(p.slotId, p.owner, m().name)}>
                      <Icon name="add" /> Linked mesh…
                    </button>
                  }
                >
                  {(l) => (
                    <div class="linked-box">
                      <div>
                        <Icon name="link" size={12} /> Linked to <b>“{l().mesh}”</b>
                        {l().slot && l().slot !== p.slotId ? ` on ${doc().skeleton.slots.find((s) => s.id === l().slot)?.name ?? "?"}` : ""}
                        {l().skin ? ` in ${doc().skeleton.skins.find((k) => k.id === l().skin)?.name ?? "?"}` : ""}. Its vertices and weights come from there: edit that mesh.
                      </div>
                      <Check
                        label="Follow its deform keys"
                        title="Play the parent mesh's deform keys on this mesh too (Spine: inherit timelines)"
                        checked={l().deform}
                        onChange={(v) => apply("updateAttachment", { slot: p.slotId, attachment: m().name, skin: p.owner.id, props: { linked: { ...l(), deform: v } } })}
                      />
                      <button title="Make this a normal mesh with its own copy of the geometry" onClick={() => apply("updateAttachment", { slot: p.slotId, attachment: m().name, skin: p.owner.id, props: { linked: null } })}>
                        Unlink
                      </button>
                    </div>
                  )}
                </Show>
                <Show when={!m().linked}>
                  <BindBones slotId={p.slotId} attachment={m().name} skin={p.owner.id} />
                  <Show when={selectedSlotIds().length <= 1}>
                    <VertexColorTools />
                  </Show>
                </Show>
                <button
                  disabled={!!m().linked}
                  title={
                    m().linked
                      ? "A linked mesh uses its parent's shape: re-trace the parent instead"
                      : m().weights?.length
                        ? "Rebuild this mesh from the image's visible pixels, where it sits now, and bind it again to the same bones"
                        : "Rebuild this mesh from the image's visible pixels, where it sits now"
                  }
                  onClick={() => void retraceMesh(p.slotId, p.owner.id, m())}
                >
                  Re-trace outline…
                </button>
                <Show when={m().linked}>
                  <div class="hint">Linked meshes take their shape from the parent mesh, so they can't be re-traced.</div>
                </Show>
              </>
            );
          }}
        </Match>
        <Match when={p.att.type === "clipping" && p.att}>
          {(a) => <ClippingEditor slotId={p.slotId} att={a() as ClippingAttachment} set={set} />}
        </Match>
        <Match when={p.att.type === "outline" && p.att}>
          {(a) => <OutlineEditor slotId={p.slotId} att={a() as OutlineAttachment} set={set} />}
        </Match>
        <Match when={p.att.type === "path" && p.att}>
          {(a) => <PathAttachmentEditor slotId={p.slotId} att={a() as Extract<Attachment, { type: "path" }>} owner={p.owner} />}
        </Match>
        <Match when={p.att.type === "sequence" && p.att}>
          {(_a) => <SequenceEditor slotId={p.slotId} att={p.att as SequenceAttachment} owner={p.owner} />}
        </Match>
        <Match when={p.att.type === "particles" && p.att}>
          {(_a) => <ParticlesEditor slotId={p.slotId} att={p.att as Extract<Attachment, { type: "particles" }>} owner={p.owner} />}
        </Match>
        <Match when={p.att.type === "boundingBox" && p.att}>
          {(a) => (
            <BoundingBoxTools
              t={{ slotId: p.slotId, slotBone: doc().skeleton.slots.find((s) => s.id === p.slotId)?.bone ?? "", name: a().name, att: a() as Extract<Attachment, { type: "boundingBox" }> }}
            />
          )}
        </Match>
      </Switch>
      <button class="danger" onClick={() => void deleteAttachmentAsk(p.slotId, p.att.name, p.owner.id)}>
        Delete attachment
      </button>
    </Section>
  );
}

/**
 * Add an attachment from the slot Inspector. A slot shows one attachment at a time, so when this slot already shows
 * something the new attachment goes into a new slot on the same bone, just in front of this one (the boot keeps its
 * image and the flames are drawn over it). An empty slot takes it directly. The new slot is selected.
 */
function addAttachment(slotId: string, kind: string, op: string, args: Record<string, unknown>) {
  const d = doc();
  const index = d.skeleton.slots.findIndex((s) => s.id === slotId);
  const slot = d.skeleton.slots[index];
  if (!slot) return;
  if (!slot.attachment) {
    apply(op, { slot: slotId, ...args });
    return;
  }
  let added: string | undefined;
  transaction(`Add ${kind}`, () => {
    const r = store.apply("addSlot", { bone: slot.bone, name: `${slot.name} ${kind}`, index: index + 1 }) as { id: string };
    store.apply(op, { slot: r.id, ...args });
    added = r.id;
  });
  if (added) setSelection({ kind: "slot", id: added });
}

/**
 * "+ Particles… → Custom…": a new emitter from a blank start, a built-in preset or one of yours, optionally with one
 * of the project's images as the particle (leaves, stars, bubbles), in one step.
 */
async function addCustomParticles(slotId: string) {
  const d = doc();
  const starts = [
    { value: "", label: "Blank (a gentle puff of dots)" },
    ...PRESET_NAMES.map((n) => ({ value: n, label: n })),
    ...userPresetNames().map((n) => ({ value: n, label: `★ ${n}` })),
  ];
  const r = await askForm({
    title: "Custom particles",
    message: "Start from a preset (or nothing) and pick an image to use as each particle. Every setting can be changed afterwards in the Inspector, and saved as your own preset.",
    fields: [
      { key: "name", label: "Name", type: "text", value: "particles", validate: (v) => (v.trim() ? null : "Give it a name") },
      { key: "start", label: "Start from", type: "choice", compact: true, value: "", options: starts },
      { key: "image", label: "Particle image", type: "choice", compact: true, value: "", options: [{ value: "", label: "None (round particles)" }, ...d.images.map((i) => ({ value: i.id, label: i.name }))] },
    ],
    confirmLabel: "Add",
  });
  if (!r) return;
  const start = String(r.start ?? "");
  const base = start ? (presetSettings(start) ?? {}) : {};
  const image = String(r.image ?? "");
  addAttachment(slotId, "particles", "addParticles", { ...base, ...(image ? { look: "image", image } : {}), name: String(r.name).trim(), ...skinArg() });
}

/** A nested skeleton hosted by the selected slot: what it plays, its clock, and removing it. */
function NestedSection(p: { id: string }) {
  const n = () => doc().skeleton.nested?.find((x) => x.id === p.id);
  const anims = () => n()!.animations.map((id) => doc().animations.find((a) => a.id === id)).filter((a) => !!a);
  return (
    <Show when={n()}>
      <Section title={`Nested skeleton · ${n()!.name}`}>
        <div class="hint">Shown while this slot has an attachment; its parts are named “{n()!.name}/…”. It plays on its own clock, so Animate mode shows it at the playhead.</div>
        <TextField label="Name" value={n()!.name} onCommit={(v) => apply("updateNestedSkeleton", { nested: p.id, name: v })} />
        <SelectField
          label="Plays"
          value={n()!.animation ?? ""}
          options={[...anims().map((a) => ({ value: a!.id, label: a!.name.slice(n()!.name.length + 1) })), { value: "", label: "Nothing (setup pose)" }]}
          onCommit={(v) => apply("updateNestedSkeleton", { nested: p.id, animation: v || null })}
        />
        <div class="btn-row">
          <NumberField label="Speed" value={n()!.speed} onCommit={(v) => apply("updateNestedSkeleton", { nested: p.id, speed: v })} />
          <NumberField label="Start (s)" value={n()!.offset} onCommit={(v) => apply("updateNestedSkeleton", { nested: p.id, offset: v })} />
          <label class="check">
            <input type="checkbox" checked={n()!.loop} onChange={(e) => apply("updateNestedSkeleton", { nested: p.id, loop: e.currentTarget.checked })} /> Loop
          </label>
        </div>
        <button class="danger" title="Remove its bones, parts, constraints and animations" onClick={() => apply("deleteNestedSkeleton", { nested: p.id })}>
          Remove nested skeleton
        </button>
      </Section>
    </Show>
  );
}

function SlotInspector(p: { id: string; attachment?: string }) {
  const slot = () => doc().skeleton.slots.find((s) => s.id === p.id);
  const atts = () => slotAttachments(doc(), p.id, shownSkinId()).map((e) => e.name);
  const attName = () => p.attachment ?? slot()?.attachment ?? null;
  const att = () => getAttachment(doc(), p.id, attName(), shownSkinId());
  const owner = () => attachmentOwner(doc(), p.id, attName(), shownSkinId());
  const index = () => doc().skeleton.slots.findIndex((s) => s.id === p.id);
  const animate = () => mode() === "animate";
  return (
    <Show when={slot()}>
      <Show when={selectedSlotIds().length > 1}>
        <AlignSection kind="slot" count={selectedSlotIds().length} />
        <MultiMeshTools />
      </Show>
      <For each={(doc().skeleton.nested ?? []).filter((n) => n.slot === p.id)}>{(n) => <NestedSection id={n.id} />}</For>
      <Section title="Slot">
        <TextField label="Name" value={slot()!.name} onCommit={(v) => apply("updateSlot", { slot: p.id, name: v })} />
        <SelectField label="Bone" value={slot()!.bone} options={doc().skeleton.bones.map((b) => ({ value: b.id, label: b.name }))} onCommit={(v) => apply("updateSlot", { slot: p.id, bone: v })} />
        <ColorField
          label="Color"
          value={slot()!.color}
          onCommit={(v) => (animate() ? keySlot(p.id, "color", v) : apply("updateSlot", { slot: p.id, color: v }))}
          onKey={animate() ? () => keySlot(p.id, "color", slot()!.color) : undefined}
          keyed={animate() && isKeyed("slot", p.id, "color")}
        />
        <DarkColorField slotId={p.id} dark={slot()!.dark} animate={animate()} keyed={animate() && isKeyed("slot", p.id, "dark")} />
        <SelectField
          label="Showing"
          value={slot()!.attachment ?? ""}
          options={[{ value: "", label: "(hidden)" }, ...atts().map((a) => ({ value: a, label: a }))]}
          onCommit={(v) => (animate() ? keySlot(p.id, "attachment", v || null) : apply("updateSlot", { slot: p.id, attachment: v || null }))}
        />
        <SelectField
          label="Blend"
          value={slot()!.blend}
          options={["normal", "additive", "multiply", "screen"].map((v) => ({ value: v, label: v }))}
          onCommit={(v) => apply("updateSlot", { slot: p.id, blend: v })}
        />
        <div class="field draw-order" title="Draw order: slots later in the list are drawn on top">
          <span>Draw order</span>
          <button title={tip("Send to back", "edit.sendToBack")} onClick={() => reorderSlot(p.id, "back")} disabled={index() === 0}><Icon name="toBack" /></button>
          <button title={tip("Send backward", "edit.sendBackward")} onClick={() => reorderSlot(p.id, "backward")} disabled={index() === 0}><Icon name="down" /></button>
          <button title={tip("Bring forward", "edit.bringForward")} onClick={() => reorderSlot(p.id, "forward")} disabled={index() === doc().skeleton.slots.length - 1}><Icon name="up" /></button>
          <button title={tip("Bring to front", "edit.bringToFront")} onClick={() => reorderSlot(p.id, "front")} disabled={index() === doc().skeleton.slots.length - 1}><Icon name="toFront" /></button>
          <span class="muted small">{index() + 1} / {doc().skeleton.slots.length}</span>
        </div>
        <Show when={animate() && slot()!.folder}>
          <div class="field draw-order" title="Key this part's place among the parts of its folder at the playhead, on the folder's own draw order timeline (other parts keep their order)">
            <span>In “{slot()!.folder}”</span>
            <button title="Key it one place further back in its folder" onClick={() => keyFolderOrder(p.id, "backward")}><Icon name="down" /></button>
            <button title="Key it one place further forward in its folder" onClick={() => keyFolderOrder(p.id, "forward")}><Icon name="up" /></button>
            <span class="muted small">key</span>
          </div>
        </Show>
        <div class="btn-row">
          <button class="danger" onClick={() => void deleteSlotAsk(p.id)}>
            Delete
          </button>
        </div>
        <div class="btn-row">
          <button onClick={() => addAttachment(p.id, "shape", "addShape", { name: `shape${atts().length + 1}`, shape: "ellipse", width: 50, height: 50, fill: "#ff9f43", ...skinArg() })}><Icon name="add" /> Shape</button>
          <button
            title="Text; {input} or {input:0.00} shows a state machine input"
            onClick={() => addAttachment(p.id, "text", "addText", { name: atts().includes("text") ? `text${atts().length + 1}` : "text", text: "Text", ...skinArg() })}
          >
            <Icon name="add" /> Text
          </button>
          <button onClick={() => addAttachment(p.id, "hit box", "addBoundingBox", { width: 100, height: 100, ...skinArg() })}><Icon name="add" /> Hit box</button>
          <button title="A bounding circle: one centre and a radius, cheaper to test in games" onClick={() => addAttachment(p.id, "hit circle", "addBoundingBox", { radius: 50, ...skinArg() })}><Icon name="add" /> Hit circle</button>
          <button onClick={() => addAttachment(p.id, "point", "addPoint", { ...skinArg() })}><Icon name="add" /> Point</button>
          <button title="Put a whole skeleton from another project in this slot, playing its own animation (a prop, a pet, a vehicle)" onClick={() => pickNestedSkeleton(p.id)}>
            <Icon name="add" /> Nested skeleton…
          </button>
          <button
            title="Add a clipping mask: slots after this one in draw order are drawn only inside its outline"
            onClick={() => addAttachment(p.id, "mask", "addClipping", { name: atts().includes("mask") ? `mask${atts().length + 1}` : "mask", width: 120, height: 60, radius: 12, ...skinArg() })}
          >
            <Icon name="add" /> Mask
          </button>
          <button
            title="A line and/or glow around this part. Select several parts first to outline them together as one shape (Shift+click in the Skeleton tree)"
            onClick={() => addOutlineBehind(p.id)}
          >
            <Icon name="add" /> Outline
          </button>
          <button title="Bezier path for path constraints" onClick={() => addAttachment(p.id, "path", "addPath", { name: `path${atts().length + 1}`, anchors: [0, 0, 80, 40, 160, 0], ...skinArg() })}>
            <Icon name="add" /> Path
          </button>
          <select
            class="add-select"
            title="Add a particle emitter (emits from this slot's bone)"
            value=""
            onChange={(e) => {
              const pick = e.currentTarget.value;
              e.currentTarget.value = "";
              if (!pick) return;
              if (pick === "custom") return void addCustomParticles(p.id);
              if (pick.startsWith("user:")) {
                const name = pick.slice(5);
                const props = presetSettings(name);
                if (props) addAttachment(p.id, "particles", "addParticles", { ...props, name, ...skinArg() });
                return;
              }
              addAttachment(p.id, "particles", "addParticles", { preset: pick, ...skinArg() });
            }}
          >
            <option value="">+ Particles…</option>
            <For each={PRESET_NAMES}>{(n) => <option value={n}>{n}</option>}</For>
            <For each={userPresetNames()}>{(n) => <option value={`user:${n}`}>★ {n}</option>}</For>
            <option value="custom">Custom… (your own image, any start)</option>
          </select>
        </div>
        <Show when={activeSkin()}>
          <div class="hint">New attachments go into skin “{activeSkin()!.name}”.</div>
        </Show>
      </Section>
      <Show when={att() && owner()}>
        <AttachmentEditor slotId={p.id} att={att()!} owner={owner()!} />
      </Show>
    </Show>
  );
}

function IkInspector(p: { id: string }) {
  const c = () => doc().skeleton.ik.find((x) => x.id === p.id);
  const name = (id: string) => doc().skeleton.bones.find((b) => b.id === id)?.name ?? id;
  const set = (props: Record<string, unknown>) => apply("updateIkConstraint", { constraint: p.id, ...props });
  return (
    <Show when={c()}>
      <Section title="IK constraint">
        <TextField label="Name" value={c()!.name} onCommit={(v) => set({ name: v })} />
        <div class="hint">
          {c()!.bones.map(name).join(" → ")} reach for <b>{name(c()!.target)}</b>. Move the target bone to pose the chain.
        </div>
        <AnimateHint />
        <SelectField label="Target" value={c()!.target} options={doc().skeleton.bones.map((b) => ({ value: b.id, label: b.name }))} onCommit={(v) => set({ target: v })} />
        <CNumber kind="ik" id={p.id} prop="mix" label="Mix" step={0.01} min={0} max={1} value={c()!.mix} />
        <Show when={c()!.bones.length === 2}>
          <CNumber kind="ik" id={p.id} prop="softness" label="Softness" min={0} value={c()!.softness} />
        </Show>
        <IkSwitch id={p.id} prop="bend" label="Bend +" title="Which way the elbow/knee bends" checked={c()!.bendPositive} onSetup={(v) => set({ bendPositive: v })} on={1} off={-1} />
        <IkSwitch id={p.id} prop="stretch" label="Stretch" title="Scale bones up to reach a far target" checked={c()!.stretch} onSetup={(v) => set({ stretch: v })} />
        <Show when={c()!.bones.length === 1}>
          <IkSwitch id={p.id} prop="compress" label="Compress" title="Scale the bone down when the target is closer than its length" checked={c()!.compress} onSetup={(v) => set({ compress: v })} />
        </Show>
        <Show when={c()!.stretch || (c()!.bones.length === 1 && c()!.compress)}>
          <Check label="Uniform" title="Scale both axes when stretching or compressing, so the art keeps its proportions" checked={!!c()!.uniform} onChange={(v) => set({ uniform: v })} />
          <Show when={!c()!.uniform}>
            <Check label="Volume" title="Keep volume: the bone gets thinner as it stretches and wider as it squashes" checked={!!c()!.volume} onChange={(v) => set({ volume: v })} />
          </Show>
        </Show>
        <SkinMembership kind="constraints" id={p.id} />
        <button class="danger" onClick={() => void deleteConstraintAsk(p.id, "IK")}>
          Delete
        </button>
      </Section>
      <ConstraintOrderSection current={p.id} />
    </Show>
  );
}

function BonesHint(p: { bones: string[]; verb: string; target: string }) {
  const name = (id: string) => doc().skeleton.bones.find((b) => b.id === id)?.name ?? doc().skeleton.slots.find((s) => s.id === id)?.name ?? id;
  return (
    <div class="hint">
      {p.bones.map(name).join(", ")} {p.verb} <b>{name(p.target)}</b>.
    </div>
  );
}

function TransformInspector(p: { id: string }) {
  const c = () => doc().skeleton.transform.find((x) => x.id === p.id);
  const set = (props: Record<string, unknown>) => apply("updateTransformConstraint", { constraint: p.id, ...props });
  const bones = () => doc().skeleton.bones.map((b) => ({ value: b.id, label: b.name }));
  return (
    <Show when={c()}>
      <Section title="Transform constraint">
        <TextField label="Name" value={c()!.name} onCommit={(v) => set({ name: v })} />
        <BonesHint bones={c()!.bones} verb={c()!.map?.length ? "are driven by the mapping from" : c()!.relative ? "add the changes of" : "copy"} target={c()!.target} />
        <AnimateHint />
        <SelectField label="Target" value={c()!.target} options={bones()} onCommit={(v) => set({ target: v })} />
        <div class="field col">
          <span>Constrained bones</span>
          <select multiple size={4} onChange={(e) => {
            const ids = Array.from(e.currentTarget.selectedOptions).map((o) => o.value);
            if (ids.length) set({ bones: ids });
          }}>
            <For each={doc().skeleton.bones.filter((b) => b.id !== c()!.target)}>
              {(b) => <option value={b.id} selected={c()!.bones.includes(b.id)}>{b.name}</option>}
            </For>
          </select>
        </div>
        <Check label="Local" title="Copy local (parent-space) values instead of world transforms" checked={c()!.local} onChange={(v) => set({ local: v })} />
        <Check label="Relative" title="Add the target's change from its setup pose instead of copying its value" checked={c()!.relative} onChange={(v) => set({ relative: v })} />
        <Show when={c()!.map?.length}>
          <Check label="Source local" title="Read the target's local (parent-space) values; off: its world values" checked={c()!.localSource ?? c()!.local} onChange={(v) => set({ localSource: v })} />
        </Show>
        <Show when={mode() === "animate"}>
          <CNumber kind="transform" id={p.id} prop="mix" label="Mix ×" step={0.01} min={0} max={1} value={1} />
        </Show>
        <CNumber kind="transform" id={p.id} prop="mixRotate" label="Rotate" step={0.01} min={-1} max={1} value={c()!.mixRotate} />
        <CNumber kind="transform" id={p.id} prop="mixTranslate" label="Translate" step={0.01} min={-1} max={1} value={c()!.mixTranslate} />
        <CNumber kind="transform" id={p.id} prop="mixScale" label="Scale" step={0.01} min={-1} max={1} value={c()!.mixScale} />
        <CNumber kind="transform" id={p.id} prop="mixShear" label="Shear" step={0.01} min={-1} max={1} value={c()!.mixShear} />
        <Show when={!c()!.map?.length}>
          <CNumber kind="transform" id={p.id} prop="offsetRotation" label="Offset rot" value={c()!.offsetRotation} />
          <CNumber kind="transform" id={p.id} prop="offsetX" label="Offset X" value={c()!.offsetX} />
          <CNumber kind="transform" id={p.id} prop="offsetY" label="Offset Y" value={c()!.offsetY} />
          <CNumber kind="transform" id={p.id} prop="offsetScaleX" label="Offset sX" step={0.01} value={c()!.offsetScaleX} />
          <CNumber kind="transform" id={p.id} prop="offsetScaleY" label="Offset sY" step={0.01} value={c()!.offsetScaleY} />
          <CNumber kind="transform" id={p.id} prop="offsetShear" label="Offset shear" value={c()!.offsetShear} />
        </Show>
        <TransformMapEditor id={p.id} />
        <SkinMembership kind="constraints" id={p.id} />
        <button class="danger" onClick={() => void deleteConstraintAsk(p.id, "transform")}>
          Delete
        </button>
      </Section>
      <ConstraintOrderSection current={p.id} />
    </Show>
  );
}

const CHANNEL_LABELS: Record<TransformChannel, string> = { rotation: "Rotation", x: "X", y: "Y", scaleX: "Scale X", scaleY: "Scale Y", shearY: "Shear" };

/** Property mapping of a transform constraint: rows of "target <from> × scale + offset, clamped → bones' <to>". */
function TransformMapEditor(p: { id: string }) {
  const c = () => doc().skeleton.transform.find((x) => x.id === p.id);
  const rows = () => c()?.map ?? [];
  const write = (map: TransformMapping[]) => apply("updateTransformConstraint", { constraint: p.id, map });
  const patch = (i: number, change: Partial<TransformMapping> | ((m: TransformMapping) => TransformMapping)) =>
    write(rows().map((m, j) => (j !== i ? m : typeof change === "function" ? change(m) : { ...m, ...change })));
  const without = (m: TransformMapping, key: "min" | "max") => {
    const { [key]: _drop, ...rest } = m;
    return rest as TransformMapping;
  };
  const channelOptions = TRANSFORM_CHANNELS.map((ch) => ({ value: ch, label: CHANNEL_LABELS[ch] }));
  return (
    <div class="transform-map">
      <div class="field">
        <span>Mapping</span>
        <button
          title="Drive one property from another (e.g. the target's X turns these bones). Replaces copying; the mixes above still apply per written property."
          onClick={() => write([...rows(), { from: "rotation", to: "rotation", scale: 1, offset: 0 }])}
        >
          <Icon name="add" /> Add
        </button>
      </div>
      <Show when={!rows().length}>
        <div class="hint">Off: the bones copy the target. Add a mapping to drive any property from any other, with a factor, offset and limits.</div>
      </Show>
      <For each={rows()}>
        {(m, i) => (
          <div class="map-row">
            <SelectField label="Target" value={m.from} options={channelOptions} onCommit={(v) => patch(i(), { from: v })} />
            <SelectField label="→ Bones" value={m.to} options={channelOptions} onCommit={(v) => patch(i(), { to: v })} />
            <NumberField label="Factor" step={0.01} value={m.scale} onCommit={(v) => patch(i(), { scale: v })} />
            <NumberField label="Offset" value={m.offset} onCommit={(v) => patch(i(), { offset: v })} />
            <label class="field">
              <span>Limits</span>
              <input class="num-expr" placeholder="min" value={m.min ?? ""} onChange={(e) => {
                const t = e.currentTarget.value.trim();
                const v = t ? evalNumberExpr(t, m.min ?? 0) : null;
                patch(i(), (cur) => (v === null ? without(cur, "min") : { ...cur, min: v }));
              }} />
              <input class="num-expr" placeholder="max" value={m.max ?? ""} onChange={(e) => {
                const t = e.currentTarget.value.trim();
                const v = t ? evalNumberExpr(t, m.max ?? 0) : null;
                patch(i(), (cur) => (v === null ? without(cur, "max") : { ...cur, max: v }));
              }} />
              <button class="icon" title="Remove this mapping" onClick={() => write(rows().filter((_, j) => j !== i()))}>
                <Icon name="close" />
              </button>
            </label>
          </div>
        )}
      </For>
    </div>
  );
}

function PathInspector(p: { id: string }) {
  const c = () => doc().skeleton.path.find((x) => x.id === p.id);
  const set = (props: Record<string, unknown>) => apply("updatePathConstraint", { constraint: p.id, ...props });
  const opts = (xs: string[]) => xs.map((v) => ({ value: v, label: v }));
  return (
    <Show when={c()}>
      <Section title="Path constraint">
        <TextField label="Name" value={c()!.name} onCommit={(v) => set({ name: v })} />
        <BonesHint bones={c()!.bones} verb="follow the path in slot" target={c()!.target} />
        <AnimateHint />
        <SelectField label="Path slot" value={c()!.target} options={doc().skeleton.slots.map((s) => ({ value: s.id, label: s.name }))} onCommit={(v) => set({ target: v })} />
        <SelectField label="Position" value={c()!.positionMode} options={opts(["percent", "fixed"])} onCommit={(v) => set({ positionMode: v })} />
        <SelectField label="Spacing" value={c()!.spacingMode} options={opts(["length", "fixed", "percent", "proportional"])} onCommit={(v) => set({ spacingMode: v })} />
        <SelectField label="Rotate" value={c()!.rotateMode} options={opts(["tangent", "chain", "chainScale"])} onCommit={(v) => set({ rotateMode: v })} />
        <Check label="Constant speed" title="Space bones by arc length along each curve segment. Off: by the raw bezier parameter, so bones bunch where handles are short" checked={c()!.constantSpeed !== false} onChange={(v) => set({ constantSpeed: v })} />
        <CNumber kind="path" id={p.id} prop="position" label={c()!.positionMode === "percent" ? "Position %" : "Position"} step={c()!.positionMode === "percent" ? 0.01 : 1} value={c()!.position} />
        <CNumber kind="path" id={p.id} prop="spacing" label="Spacing" step={c()!.spacingMode === "percent" || c()!.spacingMode === "proportional" ? 0.01 : 1} value={c()!.spacing} />
        <CNumber kind="path" id={p.id} prop="mixRotate" label="Mix rotate" step={0.01} min={0} max={1} value={c()!.mixRotate} />
        <CNumber kind="path" id={p.id} prop="mixX" label="Mix X" step={0.01} min={0} max={1} value={c()!.mixX} />
        <CNumber kind="path" id={p.id} prop="mixY" label="Mix Y" step={0.01} min={0} max={1} value={c()!.mixY} />
        <CNumber kind="path" id={p.id} prop="offsetRotation" label="Offset rot" value={c()!.offsetRotation} />
        <SkinMembership kind="constraints" id={p.id} />
        <button class="danger" onClick={() => void deleteConstraintAsk(p.id, "path")}>
          Delete
        </button>
      </Section>
      <ConstraintOrderSection current={p.id} />
    </Show>
  );
}

function SliderInspector(p: { id: string }) {
  const c = () => doc().skeleton.sliders?.find((x) => x.id === p.id);
  const set = (props: Record<string, unknown>) => apply("updateSlider", { slider: p.id, ...props });
  const numberInputs = () =>
    doc().stateMachines.flatMap((m) => m.inputs.filter((i) => i.type === "number").map((i) => ({ value: `input:${i.id}`, label: `input ${m.name} · ${i.name}` })));
  const driver = () => (c()!.input ? `input:${c()!.input}` : `bone:${c()!.bone}`);
  const anim = () => doc().animations.find((a) => a.id === c()?.animation);
  return (
    <Show when={c()}>
      <Section title="Slider">
        <TextField label="Name" value={c()!.name} onCommit={(v) => set({ name: v })} />
        <div class="hint">
          The driver's value from <b>{c()!.from}</b> to <b>{c()!.to}</b> plays <b>{anim()?.name ?? "?"}</b> from {c()!.timeFrom ?? 0}s to {c()!.timeTo ?? (anim() ? animationDuration(anim()!) : 0)}s
          {c()!.additive ? ", added on top" : ""}. Applied before IK and the other constraints.
        </div>
        <SelectField label="Animation" value={c()!.animation} options={doc().animations.map((a) => ({ value: a.id, label: a.name }))} onCommit={(v) => set({ animation: v })} />
        <SelectField
          label="Driver"
          value={driver()}
          options={[...doc().skeleton.bones.map((b) => ({ value: `bone:${b.id}`, label: `bone ${b.name}` })), ...numberInputs()]}
          onCommit={(v) => set(v.startsWith("input:") ? { input: v.slice(6) } : { bone: v.slice(5) })}
        />
        <Show when={c()!.bone}>
          <SelectField
            label="Property"
            value={c()!.property ?? "rotation"}
            options={["rotation", "x", "y", "scaleX", "scaleY", "shearX", "shearY"].map((v) => ({ value: v, label: v }))}
            onCommit={(v) => set({ property: v })}
          />
        </Show>
        <NumberField label="From" value={c()!.from} onCommit={(v) => set({ from: v })} />
        <NumberField label="To" value={c()!.to} onCommit={(v) => set({ to: v })} />
        <NumberField label="Time from" step={0.01} value={c()!.timeFrom ?? 0} onCommit={(v) => set({ timeFrom: v })} />
        <NumberField label="Time to" step={0.01} value={c()!.timeTo ?? (anim() ? animationDuration(anim()!) : 0)} onCommit={(v) => set({ timeTo: v })} />
        <NumberField label="Mix" step={0.01} value={c()!.mix} onCommit={(v) => set({ mix: Math.min(1, Math.max(0, v)) })} />
        <Check label="Loop" title="Wrap past the range instead of stopping at its ends" checked={c()!.loop} onChange={(v) => set({ loop: v })} />
        <Check label="Additive" title="Add the animation's change on top of the pose instead of replacing it" checked={c()!.additive} onChange={(v) => set({ additive: v })} />
        <button class="danger" onClick={() => void confirmDelete(`slider “${c()!.name}”`, "Bindings that drive it stop working.", () => apply("deleteSlider", { slider: p.id }) !== undefined && setSelection(null))}>
          Delete
        </button>
      </Section>
    </Show>
  );
}

function PhysicsInspector(p: { id: string }) {
  const c = () => doc().skeleton.physics.find((x) => x.id === p.id);
  const set = (props: Record<string, unknown>) => apply("updatePhysicsConstraint", { constraint: p.id, ...props });
  return (
    <Show when={c()}>
      <Section title="Physics constraint">
        <TextField label="Name" value={c()!.name} onCommit={(v) => set({ name: v })} />
        <div class="hint">Springs lag behind the animated pose. Drag bones in the viewport or play an animation to see it.</div>
        <AnimateHint />
        <SelectField label="Bone" value={c()!.bone} options={doc().skeleton.bones.map((b) => ({ value: b.id, label: b.name }))} onCommit={(v) => set({ bone: v })} />
        <CNumber kind="physics" id={p.id} prop="rotate" label="Rotate" step={0.01} min={0} max={1} value={c()!.rotate} />
        <CNumber kind="physics" id={p.id} prop="x" label="Move X" step={0.01} min={0} max={1} value={c()!.x} />
        <CNumber kind="physics" id={p.id} prop="y" label="Move Y" step={0.01} min={0} max={1} value={c()!.y} />
        <CNumber kind="physics" id={p.id} prop="scaleX" label="Stretch" step={0.01} min={0} max={1} value={c()!.scaleX} />
        <Show when={c()!.scaleX > 0}>
          <Check label="Volume" title="Keep volume: the bone gets thinner as the simulation stretches it" checked={!!c()!.volume} onChange={(v) => set({ volume: v })} />
        </Show>
        <CNumber kind="physics" id={p.id} prop="inertia" label="Inertia" step={0.01} min={0} max={1} value={c()!.inertia} />
        <CNumber kind="physics" id={p.id} prop="strength" label="Strength" min={0} value={c()!.strength} />
        <CNumber kind="physics" id={p.id} prop="damping" label="Damping" step={0.1} min={0} value={c()!.damping} />
        <CNumber kind="physics" id={p.id} prop="mass" label="Mass" step={0.05} min={0.01} value={c()!.mass} />
        <CNumber kind="physics" id={p.id} prop="gravity" label="Gravity" value={c()!.gravity} />
        <CNumber kind="physics" id={p.id} prop="wind" label="Wind" value={c()!.wind} />
        <CNumber kind="physics" id={p.id} prop="mix" label="Mix" step={0.01} min={0} max={1} value={c()!.mix} />
        <CNumber kind="physics" id={p.id} prop="fps" label="Steps/s" min={1} max={480} value={c()!.fps} />
        <SkinMembership kind="constraints" id={p.id} />
        <button class="danger" onClick={() => void deleteConstraintAsk(p.id, "physics")}>
          Delete
        </button>
      </Section>
      <ConstraintOrderSection current={p.id} />
    </Show>
  );
}

function ImageInspector(p: { id: string }) {
  const img = () => doc().images.find((i) => i.id === p.id);
  return (
    <Show when={img()}>
      <Section title="Image">
        <div class="image-preview">
          <Show when={imageFor(img()!)}>{(el) => <img src={el().src} alt={img()!.name} />}</Show>
        </div>
        <div class="hint">
          {img()!.name} · {img()!.width}×{img()!.height}
          {doc().atlas?.regions.some((r) => r.image === p.id) ? " · packed in atlas" : ""}
        </div>
        <button class="danger" onClick={() => void confirmDelete(`image “${img()!.name}”`, "Attachments that use it are removed too.", () => apply("deleteImage", { image: p.id }) !== undefined && setSelection(null))}>
          Delete image
        </button>
      </Section>
    </Show>
  );
}

/**
 * Background: a checkbox turns it on (off = transparent, the default), then a colour and its opacity in percent.
 */
function BackgroundField() {
  const bg = () => doc().background;
  const on = () => bg() !== null;
  const color = () => (bg() ?? lastBackground()).slice(0, 7);
  const opacity = () => {
    const v = bg() ?? lastBackground();
    return v.length >= 9 ? Math.round((parseInt(v.slice(7, 9), 16) / 255) * 100) : 100;
  };
  const hexA = (pct: number) => (pct >= 100 ? "" : Math.round((pct / 100) * 255).toString(16).padStart(2, "0"));
  return (
    <div class="field bg-field" title="Off: no background, so the artboard shows a checkerboard and the player and exports are transparent. Also the BG button above the viewport.">
      <span>Background</span>
      <input type="checkbox" aria-label="Background on" checked={on()} onChange={(e) => setBackground(e.currentTarget.checked ? lastBackground() : null)} />
      <Show when={on()} fallback={<span class="muted small">transparent</span>}>
        <input type="color" aria-label="Background colour" value={color()} onChange={(e) => setBackground(e.currentTarget.value + hexA(opacity()))} />
        <input
          type="number"
          class="alpha"
          aria-label="Background opacity (percent)"
          title="Opacity (%): below 100 the artboard shows through, like the checkerboard"
          min={0}
          max={100}
          step={5}
          value={opacity()}
          onChange={(e) => setBackground(color() + hexA(Math.max(0, Math.min(100, Number(e.currentTarget.value) || 0))))}
        />
        <span class="unit">%</span>
      </Show>
    </div>
  );
}

function DocumentInspector() {
  const d = () => doc();
  return (
    <Section title="Document">
      <TextField label="Name" value={d().name} onCommit={(v) => apply("setDocument", { name: v })} />
      <NumberField label="Width" value={d().width} onCommit={(v) => apply("setDocument", { width: v })} />
      <NumberField label="Height" value={d().height} onCommit={(v) => apply("setDocument", { height: v })} />
      <NumberField label="Origin X" value={d().originX} onCommit={(v) => apply("setDocument", { originX: v })} />
      <NumberField label="Origin Y" value={d().originY} onCommit={(v) => apply("setDocument", { originY: v })} />
      <BackgroundField />
      <NumberField label="FPS" value={d().fps} onCommit={(v) => apply("setDocument", { fps: v })} />
      <label class="field" title="How images are drawn when scaled, in the editor and every runtime. Off keeps hard pixel edges, for pixel art.">
        <span>Smoothing</span>
        <input type="checkbox" checked={d().textureFilter !== "nearest"} onChange={(e) => apply("setDocument", { textureFilter: e.currentTarget.checked ? "linear" : "nearest" })} />
        <span class="unit">{d().textureFilter === "nearest" ? "off (pixel art)" : "on"}</span>
      </label>
      <label class="field" title="Size (%) the rig's physics gravity and wind and IK softness were made for. They scale with the skeleton's size relative to it, so a rig exported at another size behaves the same. Default 100.">
        <span>Ref. scale</span>
        <input
          type="number"
          min={1}
          step={10}
          value={d().skeleton.referenceScale ?? 100}
          onChange={(e) => {
            const v = Number(e.currentTarget.value);
            if (v > 0) apply("setDocument", { referenceScale: v });
            else e.currentTarget.value = String(d().skeleton.referenceScale ?? 100);
          }}
        />
        <span class="unit">%</span>
      </label>
      <div class="hint">
        Select a bone or slot to edit it. Tools: V rotate · T translate · S scale · B create bone. Drop images on the viewport. Ctrl+Z undo.
      </div>
    </Section>
  );
}

export function Inspector() {
  return (
    <div class="panel inspector">
      <Switch
        fallback={
          <>
            <DocumentInspector />
            <ConstraintOrderSection />
          </>
        }
      >
        <Match when={selection()?.kind === "bone" && selection()}>{(s) => <BoneInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "slot" && selection()}>
          {(s) => <SlotInspector id={s().id} attachment={(s() as { attachment?: string }).attachment} />}
        </Match>
        <Match when={selection()?.kind === "ik" && selection()}>{(s) => <IkInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "transform" && selection()}>{(s) => <TransformInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "path" && selection()}>{(s) => <PathInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "physics" && selection()}>{(s) => <PhysicsInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "slider" && selection()}>{(s) => <SliderInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "image" && selection()}>{(s) => <ImageInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "sound" && selection()}>{(s) => <SoundInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "bus" && selection()}>{(s) => <BusInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "audio" && selection()}>{(s) => <AudioAssetInspector id={s().id} />}</Match>
        <Match when={selection()?.kind === "font" && selection()}>{(s) => <FontInspector id={s().id} />}</Match>
      </Switch>
      <Show when={bindingTarget()}>
        {(t) => (
          <Section title="Bindings">
            <div class="hint">Number inputs that drive this {t().target} every frame, after animations.</div>
            <BindingList target={t().target} object={t().id} />
          </Section>
        )}
      </Show>
    </div>
  );
}

/** The selected bone, slot or constraint, when it can be driven by an input binding. */
function bindingTarget(): { target: BindingTarget; id: string } | null {
  const s = selection();
  if (!s || s.kind === "image") return null;
  const d = doc();
  const exists = s.kind === "bone" ? d.skeleton.bones : s.kind === "slot" ? d.skeleton.slots : (d.skeleton[s.kind as "ik"] ?? []);
  return exists.some((x) => x.id === s.id) ? { target: s.kind as BindingTarget, id: s.id } : null;
}

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900];

const quoteFamily = (f: string) => (/^[\w-]+$/.test(f) && !/\s/.test(f) ? f : `"${f}"`);
/** The first family in a font list that the project has a font file for ("" when none). */
function documentFamilyOf(list: string): string {
  const have = new Map((doc().fonts ?? []).map((f) => [f.family.toLowerCase(), f.family]));
  for (const f of splitFontFamilies(list)) if (have.has(f.toLowerCase())) return have.get(f.toLowerCase())!;
  return "";
}
/** Put a family first in a font list, keeping the rest as fallbacks. */
function withFirstFamily(list: string, family: string): string {
  const rest = splitFontFamilies(list).filter((f) => f.toLowerCase() !== family.toLowerCase());
  return [quoteFamily(family), ...rest.map(quoteFamily)].join(", ") || family;
}
/** Remove the project's font families from a font list, so installed fonts apply. */
function withoutDocumentFamilies(list: string): string {
  const have = new Set((doc().fonts ?? []).map((f) => f.family.toLowerCase()));
  return splitFontFamilies(list).filter((f) => !have.has(f.toLowerCase())).map(quoteFamily).join(", ") || "sans-serif";
}

/** Text attachment: template, font and box. */
function TextAttachmentEditor(p: { att: () => Extract<Attachment, { type: "text" }>; set: (props: Record<string, unknown>) => void }) {
  const t = () => (doc(), p.att());
  const used = () => templateInputs(t().text);
  return (
    <>
      <label class="field">
        <span>Text</span>
        <textarea rows={2} value={t().text} onChange={(e) => p.set({ text: e.currentTarget.value })} />
      </label>
      <div class="hint">
        {"{name}"} shows an input; {"{name:0.00}"} formats numbers (#,##0 thousands, + sign, % percent, any other characters kept).
        <Show when={used().length}> Uses: {used().join(", ")}.</Show>
      </div>
      <TextField label="Font" value={t().font} placeholder="sans-serif" onCommit={(v) => p.set({ font: v || "sans-serif" })} />
      <SelectField
        label="Project font"
        value={documentFamilyOf(t().font)}
        options={[
          { value: "", label: "(installed fonts only)" },
          ...[...new Set((doc().fonts ?? []).map((f) => f.family))].map((f) => ({ value: f, label: f })),
          { value: "@add", label: "Add a font file…" },
        ]}
        onCommit={(v) => {
          if (v === "@add") {
            void pickFonts().then((id) => {
              const fam = (doc().fonts ?? []).find((f) => f.id === id)?.family;
              if (fam) p.set({ font: withFirstFamily(t().font, fam) });
            });
          } else p.set({ font: v ? withFirstFamily(t().font, v) : withoutDocumentFamilies(t().font) });
        }}
      />
      <NumberField label="Size" value={t().size} onCommit={(v) => p.set({ size: Math.max(1, v) })} />
      <SelectField label="Weight" value={String(t().weight)} options={WEIGHTS.map((w) => ({ value: String(w), label: String(w) }))} onCommit={(v) => p.set({ weight: Number(v) })} />
      <SelectField label="Align" value={t().align} options={["left", "center", "right"].map((v) => ({ value: v, label: v }))} onCommit={(v) => p.set({ align: v })} />
      <ColorField label="Color" value={t().color} onCommit={(v) => p.set({ color: v })} />
      <ColorField label="Outline" value={t().outline ?? "#000000"} onCommit={(v) => p.set({ outline: v, outlineWidth: t().outlineWidth || 2 })} />
      <NumberField label="Outline W" value={t().outlineWidth ?? 0} onCommit={(v) => p.set({ outlineWidth: Math.max(0, v), outline: t().outline ?? "#000000" })} />
      <NumberField label="Box W" value={t().width} onCommit={(v) => p.set({ width: Math.max(1, v) })} />
      <NumberField label="Box H" value={t().height} onCommit={(v) => p.set({ height: Math.max(1, v) })} />
      <button title="Size the box (alignment frame and hit area) to the text, estimated" onClick={() => p.set(estimateTextBox(t().text, t().size))}>
        Fit box to text
      </button>
    </>
  );
}

/** Clipping mask: which slots it clips, and its outline (regenerated as a rect or ellipse). */
function ClippingEditor(p: { slotId: string; att: ClippingAttachment; set: (props: Record<string, unknown>) => void }) {
  const att = () => (doc(), p.att);
  const slots = () => doc().skeleton.slots;
  const after = () => slots().slice(slots().findIndex((s) => s.id === p.slotId) + 1);
  const clippedCount = () => {
    const list = after();
    const end = att().end;
    const i = end ? list.findIndex((s) => s.id === end) : -1;
    return i >= 0 ? i + 1 : list.length;
  };
  // Outline parameters are seeded from the current polygon's bounds.
  const bounds = () => {
    const v = att().vertices;
    const xs = v.filter((_, i) => i % 2 === 0);
    const ys = v.filter((_, i) => i % 2 === 1);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0, height: y1 - y0 };
  };
  /** What the outline looks like: a (rounded) rect or ellipse made by this panel, or a custom polygon. */
  const kind = (): { shape: "rect" | "ellipse" | "custom"; radius: number } => {
    const v = att().vertices;
    const b = bounds();
    const top = v.filter((_, i) => i % 2 === 0).filter((_, k) => Math.abs(v[k * 2 + 1] - (b.y + b.height / 2)) < 1e-3);
    const n = v.length / 2;
    if (n === 4 && top.length === 2) return { shape: "rect", radius: 0 };
    if (top.length === 2 && n > 4 && n % 4 === 0) return { shape: "rect", radius: Math.max(0, Math.min(...top) - (b.x - b.width / 2)) };
    if (n === 32 && top.length === 1) return { shape: "ellipse", radius: 0 };
    return { shape: "custom", radius: 0 };
  };
  const regen = (o: Partial<{ x: number; y: number; width: number; height: number; radius: number; shape: "rect" | "ellipse" }>) => {
    const k = kind();
    const b = { ...bounds(), radius: k.radius, shape: k.shape === "custom" ? "rect" : k.shape, ...o };
    const vertices = shapeOutline({ type: "shape", name: "", shape: b.shape, x: b.x, y: b.y, rotation: 0, width: Math.max(1, b.width), height: Math.max(1, b.height), radius: b.radius, fill: "#000" }).map(
      (v) => Math.round(v * 1000) / 1000,
    );
    p.set({ vertices });
  };
  /** Move/resize: regenerate made shapes (keeps corner radius exact), scale/translate custom polygons. */
  const reshape = (o: Partial<{ x: number; y: number; width: number; height: number }>) => {
    if (kind().shape !== "custom") return regen(o);
    const b = bounds();
    const t = { ...b, ...o };
    const sx = b.width ? t.width / b.width : 1;
    const sy = b.height ? t.height / b.height : 1;
    p.set({ vertices: att().vertices.map((v, i) => Math.round((i % 2 === 0 ? t.x + (v - b.x) * sx : t.y + (v - b.y) * sy) * 1000) / 1000) });
  };
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return (
    <>
      <div class="hint">
        Not drawn. {att().inverse ? "Cuts" : "Clips"} {clippedCount()} slot{clippedCount() === 1 ? "" : "s"} drawn after this one (draw order){" "}
        {att().inverse ? "where they overlap its outline: only the parts outside it are drawn." : "to its outline."}
      </div>
      <Check
        label="Inverse"
        title="Hide what is inside the outline instead of outside it: cut-outs, holes and reveal wipes"
        checked={!!att().inverse}
        onChange={(v) => p.set({ inverse: v })}
      />
      <SelectField
        label="Clip until"
        value={att().end ?? ""}
        options={[{ value: "", label: "every slot after it" }, ...after().map((s) => ({ value: s.id, label: s.name }))]}
        onCommit={(v) => p.set({ end: v || null })}
      />
      <SelectField
        label="Outline"
        value={kind().shape}
        options={[{ value: "rect", label: "rectangle" }, { value: "ellipse", label: "ellipse" }, ...(kind().shape === "custom" ? [{ value: "custom" as const, label: "custom polygon" }] : [])]}
        onCommit={(v) => v !== "custom" && regen({ shape: v, radius: v === "rect" ? kind().radius : 0 })}
      />
      <NumberField label="X" value={r2(bounds().x)} onCommit={(v) => reshape({ x: v })} />
      <NumberField label="Y" value={r2(bounds().y)} onCommit={(v) => reshape({ y: v })} />
      <NumberField label="Width" value={r2(bounds().width)} onCommit={(v) => reshape({ width: v })} />
      <NumberField label="Height" value={r2(bounds().height)} onCommit={(v) => reshape({ height: v })} />
      <Show when={kind().shape === "rect"}>
        <NumberField label="Radius" value={r2(kind().radius)} onCommit={(v) => regen({ radius: Math.max(0, v) })} />
      </Show>
    </>
  );
}

/** An outline or glow: its look, and how far up the draw order it reaches. */
function OutlineEditor(p: { slotId: string; att: OutlineAttachment; set: (props: Record<string, unknown>) => void }) {
  const att = () => (doc(), p.att);
  const after = () => {
    const slots = doc().skeleton.slots;
    return slots.slice(slots.findIndex((s) => s.id === p.slotId) + 1);
  };
  const count = () => {
    const list = after();
    const group = att().slots;
    if (group) return list.filter((s) => group.includes(s.id)).length;
    const i = att().end ? list.findIndex((s) => s.id === att().end) : -1;
    return i >= 0 ? i + 1 : list.length;
  };
  const folders = () => [...new Set(after().map((s) => s.folder).filter((f): f is string => !!f))].sort();
  const inFolder = (f: string) => after().filter((s) => s.folder === f || s.folder?.startsWith(`${f}/`)).map((s) => s.id);
  /** What the outline goes around: a run of the draw order, or a group (shown as a folder when it is exactly one). */
  const around = () => {
    const group = att().slots;
    if (!group) return "range";
    const f = folders().find((x) => {
      const ids = inFolder(x);
      return ids.length === group.length && ids.every((id) => group.includes(id));
    });
    return f ? `folder:${f}` : "group";
  };
  const setAround = (v: string) => {
    if (v === "range") p.set({ slots: null });
    else if (v.startsWith("folder:")) p.set({ slots: inFolder(v.slice(7)), end: null });
    else p.set({ slots: after().slice(0, count()).map((s) => s.id), end: null });
  };
  const toggle = (id: string, on: boolean) => {
    const group = att().slots ?? [];
    p.set({ slots: on ? [...group, id] : group.filter((x) => x !== id) });
  };
  return (
    <>
      <div class="hint">
        One line around the outer edge of {count()} slot{count() === 1 ? "" : "s"} together, drawn behind them. To change its colour over time, make the colour white and key this slot's Color; key its alpha to
        fade it.
      </div>
      <SelectField
        label="Around"
        value={around()}
        options={[{ value: "range", label: "slots after it" }, { value: "group", label: "a group of parts" }, ...folders().map((f) => ({ value: `folder:${f}`, label: `folder “${f}”` }))]}
        onCommit={setAround}
      />
      <Show
        when={att().slots}
        fallback={
          <SelectField
            label="Until"
            value={att().end ?? ""}
            options={[{ value: "", label: "the last slot" }, ...after().map((s) => ({ value: s.id, label: s.name }))]}
            onCommit={(v) => p.set({ end: v || null })}
          />
        }
      >
        <For each={after()}>{(s) => <Check label={s.name} checked={att().slots!.includes(s.id)} onChange={(v) => toggle(s.id, v)} />}</For>
      </Show>
      <ColorField label="Color" value={att().color} onCommit={(v) => p.set({ color: v })} />
      <NumberField label="Thickness" value={att().width} onCommit={(v) => p.set({ width: Math.max(0, v) })} />
      <NumberField label="Glow" value={att().glow ?? 0} onCommit={(v) => p.set({ glow: Math.max(0, v) })} />
      <Show when={(att().glow ?? 0) > 0}>
        <ColorField label="Glow color" value={att().glowColor ?? att().color} onCommit={(v) => p.set({ glowColor: v })} />
      </Show>
    </>
  );
}

/** "+ Outline": a line around the selected parts, on a new slot right behind them, in one undo step. */
function addOutlineBehind(slotId: string) {
  const slots = doc().skeleton.slots;
  const ids = selectedSlotIds().includes(slotId) ? selectedSlotIds() : [slotId];
  const at = ids.map((id) => slots.findIndex((s) => s.id === id)).filter((i) => i >= 0);
  if (!at.length) return;
  const root = doc().skeleton.bones.find((b) => !b.parent);
  if (!root) return;
  // Several parts with others between them in the draw order: a group of exactly those. Otherwise a run of slots.
  const first = Math.min(...at);
  const last = Math.max(...at);
  const reach = last - first + 1 === at.length ? { end: slots[last].id } : { slots: at.map((i) => slots[i].id) };
  let added: string | undefined;
  transaction("Add outline", () => {
    added = (store.apply("addSlot", { bone: root.id, name: "outline", index: first }) as { id: string }).id;
    store.apply("addOutline", { slot: added, ...reach, ...skinArg() });
  });
  if (added) setSelection({ kind: "slot", id: added });
}

/** "+ Linked mesh…": pick an image and a skin; the new mesh shares this one's geometry and weights. */
async function newLinkedMesh(slotId: string, owner: SkinData, parent: string) {
  const d = store.doc;
  if (!d.images.length) return;
  const skins = d.skeleton.skins;
  const others = skins.filter((k) => k.id !== owner.id);
  const r = await askForm({
    title: `New linked mesh of “${parent}”`,
    message: "It uses this mesh's vertices, triangles and weights with another image. Editing this mesh updates every linked mesh.",
    confirmLabel: "Add",
    fields: [
      { key: "image", type: "choice", label: "Image", options: d.images.map((i) => ({ value: i.id, label: i.name })) },
      {
        key: "skin",
        type: "choice",
        label: "Put it in",
        value: others[0]?.id ?? owner.id,
        options: skins.map((k) => ({ value: k.id, label: k.id === owner.id ? `${k.name} (this skin, needs another name)` : `${k.name} skin (same name: this outfit's version)` })),
      },
      { key: "name", type: "text", label: "Name", value: parent },
    ],
  });
  if (!r) return;
  apply("addLinkedMesh", { slot: slotId, skin: r.skin, name: r.name, image: r.image, parent, parentSkin: owner.id, activate: false });
}

/**
 * Two-colour tint (Spine's "tint black"): the colour the image's dark parts become, while Color tints the light
 * parts. Off = black (the usual tint). Keyable in Animate mode.
 */
function DarkColorField(p: { slotId: string; dark?: string; animate: boolean; keyed: boolean }) {
  const set = (v: string | null) =>
    p.animate ? keySlot(p.slotId, "dark", v ?? "#000000") : apply("updateSlot", { slot: p.slotId, dark: v });
  return (
    <label class="field" title="Two-colour tint: the colour the image's dark parts become (Color tints the light parts). Off means black, the usual tint.">
      <span>Dark color</span>
      <input type="checkbox" checked={!!p.dark} onChange={(e) => set(e.currentTarget.checked ? "#3a3a6a" : null)} aria-label="Use a dark colour" />
      <Show when={p.dark || p.keyed}>
        <input type="color" value={(p.dark ?? "#000000").slice(0, 7)} onChange={(e) => set(e.currentTarget.value)} />
      </Show>
      <Show when={p.animate}>
        <button class="key-btn" classList={{ keyed: p.keyed }} title="Set a dark colour key at the current time" onClick={() => keySlot(p.slotId, "dark", p.dark ?? "#000000")}>
          <Icon name="key" size={12} />
        </button>
      </Show>
    </label>
  );
}

/**
 * "Only in skins": skins that list this bone or constraint. Anything listed in a skin is active only while a skin
 * listing it is shown (Spine skin bones / constraints).
 */
function SkinMembership(p: { kind: "bones" | "constraints"; id: string }) {
  const skins = () => doc().skeleton.skins.slice(1);
  const listed = () => skins().filter((k) => k[p.kind]?.includes(p.id));
  const what = p.kind === "bones" ? "bone" : "constraint";
  const toggle = (skin: string, on: boolean) => apply(on ? "addToSkin" : "removeFromSkin", { skin, [p.kind]: [p.id] });
  return (
    <div class="field col skin-membership" title={`Listed in a skin, this ${what} is active only while one of its skins is shown${p.kind === "bones" ? " (with the bones below it and their slots)" : ""}.`}>
      <span>
        Only in skins{" "}
        <span class="muted">{listed().length ? (listed().some((k) => k.id === shownSkinId() || !!activeSkinSet()?.skins.includes(k.id)) ? "· active now" : "· inactive now") : "· always active"}</span>
      </span>
      <Show when={skins().length} fallback={<span class="muted small">Add a skin (Skins list) to make this {what} skin-only.</span>}>
        <div class="chips">
          <For each={skins()}>
            {(k) => (
              <label class="chip">
                <input type="checkbox" checked={!!k[p.kind]?.includes(p.id)} onChange={(e) => toggle(k.id, e.currentTarget.checked)} />
                {k.name}
              </label>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

/** Every constraint in the order they are applied each frame, with ↑↓ to reorder. */
function ConstraintOrderSection(p: { current?: string }) {
  const list = () => constraintOrder(doc().skeleton);
  const custom = () => list().some((e) => e.data.order !== undefined);
  const skinOnly = () => new Set(doc().skeleton.skins.flatMap((k) => k.constraints ?? []));
  const move = (i: number, by: number) => {
    const ids = list().map((e) => e.data.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    apply("setConstraintOrder", { constraints: ids });
  };
  return (
    <Show when={list().length > 1 || (p.current === undefined && list().length > 0)}>
      <Section title="Constraint order">
        <div class="hint">Applied top to bottom each frame; a constraint sees the results of the ones above it.</div>
        <div class="constraint-order">
          <For each={list()}>
            {(e, i) => (
              <div class="tree-row" classList={{ selected: e.data.id === p.current }}>
                <span class="order-index muted">{i() + 1}</span>
                <span class="icon"><Icon name={CONSTRAINT_ICON[e.kind]} /></span>
                <span class="order-name" onClick={() => setSelection({ kind: e.kind, id: e.data.id } as never)}>
                  {e.data.name}
                </span>
                <Show when={skinOnly().has(e.data.id)}>
                  <span class="muted small" title="Only active in some skins">skin</span>
                </Show>
                <span class="order-btns">
                  <button class="icon-btn" disabled={i() === 0} title="Apply earlier" aria-label={`Move ${e.data.name} up`} onClick={() => move(i(), -1)}>
                    <Icon name="up" />
                  </button>
                  <button class="icon-btn" disabled={i() === list().length - 1} title="Apply later" aria-label={`Move ${e.data.name} down`} onClick={() => move(i(), 1)}>
                    <Icon name="down" />
                  </button>
                </span>
              </div>
            )}
          </For>
        </div>
        <Show when={custom()}>
          <button title="Back to IK, transform, path, physics (each in creation order)" onClick={() => apply("setConstraintOrder", { constraints: [] })}>
            Reset to default order
          </button>
        </Show>
      </Section>
    </Show>
  );
}
