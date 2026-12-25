import { type BoneData, type SequenceAttachment, type SlotData, sequenceFrameIndex, slotAttachments } from "@openbone/core";
import { For, Show, createEffect, createMemo, createRoot, createSignal, untrack } from "solid-js";
import { agentFlash } from "../agent-fx.ts";
import { activeSkin, activeSkinId, activeSkinSet, animationId, apply, currentAnimation, doc, mode, multiBones, selectedBoneId, selectedSlotIds, selection, setActiveSkinId, setAnimationId, setMode, setMultiBones, setMultiSlots, setSelection, setStateMachineId, setTime, shownSkinId, stateMachineId, time, toggleInSelection } from "../state.ts";
import { showPanel } from "../layout.ts";
import { setKeysExtending } from "../edit.ts";
import { Section } from "./fields.tsx";
import { askConfirm, askText, uniqueName } from "../dialogs.tsx";
import { AudioSection } from "./AudioPanel.tsx";
import { FontsSection } from "./FontsPanel.tsx";
import { boneLocked, cycleVis, isIsolated, isLocked, slotLocked, toggleIsolateSelection, toggleLock, visOf } from "../visibility.ts";
import { resolveImageUrl } from "../images.ts";
import { sequenceFramesShown } from "../sequence-import.ts";
import { StatsSection } from "./Stats.tsx";
import { PosesSection } from "./PosesSection.tsx";
import { Foldered, allFolderPaths, draggableItem, newFolder, setAllFolders } from "./Folders.tsx";
import { CONSTRAINT_ICON, Icon, type IconName } from "../icons.tsx";

/** Attachment type → tree icon (regions show the image icon). */
const ATTACHMENT_ICONS: Record<string, IconName> = { mesh: "mesh", linkedmesh: "mesh", boundingBox: "clip", clipping: "clipping", outline: "outline", path: "path", point: "point", sequence: "sequence", particles: "particles", shape: "shape", text: "string" };

// ---- skeleton tree: guide lines and collapsible nodes (bones and slots), like Spine's tree ----
const [collapsedNodes, setCollapsedNodes] = createSignal<Set<string>>(new Set());
const isCollapsed = (id: string) => collapsedNodes().has(id);
function setNodes(ids: string[], collapse: boolean) {
  const s = new Set(collapsedNodes());
  for (const id of ids) {
    if (collapse) s.add(id);
    else s.delete(id);
  }
  setCollapsedNodes(s);
}
/** A bone and every bone and slot under it (for Alt-click: open or close a whole branch). */
function subtreeIds(boneId: string): string[] {
  const d = doc();
  const out: string[] = [];
  const walk = (id: string) => {
    out.push(id);
    for (const s of d.skeleton.slots) if (s.bone === id) out.push(s.id);
    for (const b of d.skeleton.bones) if (b.parent === id) walk(b.id);
  };
  walk(boneId);
  return out;
}
/** Every bone and slot that has something under it. */
function allParentIds(): string[] {
  const d = doc();
  return [
    ...d.skeleton.bones.filter((b) => d.skeleton.bones.some((c) => c.parent === b.id) || d.skeleton.slots.some((s) => s.bone === b.id)).map((b) => b.id),
    ...d.skeleton.slots.map((s) => s.id),
  ];
}

// ---- search: show matching bones, slots and attachments with their parents ----
const [treeQuery, setTreeQuery] = createSignal("");
const query = () => treeQuery().trim().toLowerCase();
const matches = (name: string) => name.toLowerCase().includes(query());
/** Ids shown while searching (bones, slots, and "slotId/attachment" keys), or null when not searching. */
const searchHits = createRoot(() =>
  createMemo((): Set<string> | null => {
    if (!query()) return null;
    const d = doc();
    const vis = new Set<string>();
    const parentOf = new Map(d.skeleton.bones.map((b) => [b.id, b.parent]));
    const withAncestors = (boneId: string | null | undefined) => {
      for (let b = boneId; b; b = parentOf.get(b) ?? null) vis.add(b);
    };
    for (const b of d.skeleton.bones) if (matches(b.name)) withAncestors(b.id);
    for (const sl of d.skeleton.slots) {
      const atts = slotAttachments(d, sl.id, shownSkinId()).filter((a) => matches(a.name));
      if (!matches(sl.name) && !atts.length) continue;
      vis.add(sl.id);
      for (const a of atts) vis.add(`${sl.id}/${a.name}`);
      withAncestors(sl.bone);
    }
    return vis;
  }),
);
// ---- keyed only (Animate mode): hide bones and slots the current animation doesn't key ----
const [keyedOnly, setKeyedOnly] = createSignal(false);
export { keyedOnly, setKeyedOnly };
/** Bone and slot ids the current animation keys (with their parent bones), or null when the filter is off. */
const keyedHits = createRoot(() =>
  createMemo((): Set<string> | null => {
    const a = currentAnimation();
    if (!keyedOnly() || mode() !== "animate" || !a) return null;
    const d = doc();
    const vis = new Set<string>();
    const parentOf = new Map(d.skeleton.bones.map((b) => [b.id, b.parent]));
    const withAncestors = (boneId: string | null | undefined) => {
      for (let b = boneId; b; b = parentOf.get(b) ?? null) vis.add(b);
    };
    for (const tl of a.timelines) {
      if (!tl.keys.length) continue;
      if (tl.target === "bone") withAncestors(tl.id);
      else if (tl.target === "slot" || tl.target === "deform" || tl.target === "sequence" || tl.target === "particles") {
        const sl = d.skeleton.slots.find((s) => s.id === tl.id);
        if (!sl) continue;
        vis.add(sl.id);
        withAncestors(sl.bone);
      }
    }
    return vis;
  }),
);
const shown = (id: string) => {
  const hits = searchHits();
  if (hits && !hits.has(id)) return false;
  const keyed = keyedHits();
  if (!keyed) return true;
  const slash = id.indexOf("/");
  return keyed.has(slash < 0 ? id : id.slice(0, slash));
};
/** While searching every matching branch is open, whatever was collapsed. */
const isOpen = (id: string) => !!query() || !isCollapsed(id);

/** A name with the search match highlighted. */
function Name(p: { text: string }) {
  const parts = () => {
    const q = query();
    const i = q ? p.text.toLowerCase().indexOf(q) : -1;
    return i < 0 ? null : [p.text.slice(0, i), p.text.slice(i, i + q.length), p.text.slice(i + q.length)];
  };
  return (
    <span class="tname">
      <Show when={parts()} fallback={p.text}>
        {(x) => (
          <>
            {x()[0]}
            <mark class="tree-hit">{x()[1]}</mark>
            {x()[2]}
          </>
        )}
      </Show>
    </span>
  );
}

/** Keep a selected row visible: scroll it into view when it becomes selected (e.g. picked in the viewport). */
/** Click a bone or part row: Shift adds it to the selection (or removes it), Ctrl/⌘ removes, a plain click replaces. */
function pick(kind: "bone" | "slot", id: string, e: MouseEvent) {
  if (e.shiftKey || e.ctrlKey || e.metaKey) return toggleInSelection(kind, id, e);
  setMultiBones([]);
  setMultiSlots([]);
  setSelection({ kind, id });
}

function scrollWhenSelected(el: HTMLElement, selected: () => boolean) {
  createEffect(() => {
    if (selected()) queueMicrotask(() => el.isConnected && el.scrollIntoView({ block: "nearest", inline: "nearest" }));
  });
}

function Twisty(p: { id: string; has: boolean; subtree?: () => string[] }) {
  return (
    <span
      class="twisty"
      classList={{ leaf: !p.has }}
      title={p.has ? "Collapse / expand (Alt: the whole branch)" : undefined}
      onClick={(e) => {
        if (!p.has) return;
        e.stopPropagation();
        const collapse = !isCollapsed(p.id);
        setNodes(e.altKey && p.subtree ? p.subtree() : [p.id], collapse);
      }}
    >
      {p.has ? <Icon name={isOpen(p.id) ? "chevronDown" : "chevronRight"} size={12} /> : ""}
    </span>
  );
}

/** Eye button: shown → dimmed → hidden in the viewport (editor only). Alt-click goes the other way. */
function EyeBtn(p: { id: string; name: string }) {
  const v = () => visOf(p.id);
  return (
    <button
      class="eye-btn"
      classList={{ off: v() !== "shown" }}
      title={`${p.name}: ${v() === "shown" ? "shown" : v() === "dim" ? "dimmed" : "hidden"} in the viewport. Click: ${v() === "shown" ? "dim" : v() === "dim" ? "hide" : "show"} (editor only; Alt-click goes back)`}
      onClick={(e) => {
        e.stopPropagation();
        cycleVis(p.id, e.altKey);
      }}
    >
      <Icon name={v() === "hidden" ? "eyeOff" : "eye"} style={{ opacity: v() === "dim" ? 0.5 : 1 }} />
    </button>
  );
}

/** Lock button: a locked bone or slot (and everything under a locked bone) can't be clicked in the viewport. */
function LockBtn(p: { id: string; name: string; inherited: () => boolean }) {
  const on = () => isLocked(p.id);
  return (
    <button
      class="lock-btn"
      classList={{ on: on(), inherited: !on() && p.inherited() }}
      title={
        on()
          ? `${p.name} is locked: it can't be clicked in the viewport. Click to unlock`
          : p.inherited()
            ? `${p.name} is locked by a parent bone. Click to lock it on its own too`
            : `Lock ${p.name}: it can't be clicked in the viewport (editor only)`
      }
      onClick={(e) => {
        e.stopPropagation();
        toggleLock(p.id);
      }}
    >
      <Icon name={on() || p.inherited() ? "lock" : "unlock"} size={13} />
    </button>
  );
}

/** Small preview of an attachment's image (regions, meshes), from wherever the editor loads it. */
function Thumb(p: { image?: string }) {
  const img = () => doc().images.find((i) => i.id === p.image);
  return (
    <Show when={img()?.src}>
      <img class="tree-thumb" src={resolveImageUrl(img()!)} alt="" loading="lazy" draggable={false} />
    </Show>
  );
}

/**
 * A sequence's preview: the frame the viewport shows on this slot (its setup frame when the slot shows something
 * else), cropped out of its sprite sheet.
 */
function SequenceThumb(p: { slotId: string; att: SequenceAttachment }) {
  const frame = () => {
    doc(); // follow in-place edits of the frames and undo
    const shown = sequenceFramesShown()[`${p.slotId}/${p.att.name}`];
    const i = shown ?? sequenceFrameIndex(p.att.frames.length, p.att.mode, p.att.offset);
    return p.att.frames[Math.max(0, i)];
  };
  const style = () => {
    const f = frame();
    const i = f && doc().images.find((x) => x.id === f.image);
    if (!f || !i?.src) return null;
    const r = f.rect ?? { x: 0, y: 0, width: i.width, height: i.height };
    const k = 18 / Math.max(r.width, r.height);
    return {
      width: `${r.width * k}px`,
      height: `${r.height * k}px`,
      "background-image": `url("${resolveImageUrl(i)}")`,
      "background-size": `${i.width * k}px ${i.height * k}px`,
      "background-position": `${-r.x * k}px ${-r.y * k}px`,
    };
  };
  return (
    <Show when={style()}>
      <span class="tree-thumb seq-tree-thumb">
        <span style={style()!} />
      </span>
    </Show>
  );
}

/** Sounds a slot's listeners play (click, hover…), so they can be found and edited from the slot. */
function slotSounds(slotId: string) {
  const d = doc();
  const ids = new Set<string>();
  for (const sm of d.stateMachines)
    for (const l of sm.listeners) if (l.slot === slotId) for (const a of l.actions) if (a.type === "playSound" || a.type === "stopSound") ids.add(a.sound);
  return (d.audio?.sounds ?? []).filter((x) => ids.has(x.id) || ids.has(x.name));
}

function BoneNode(p: { bone: BoneData }) {
  const children = () => doc().skeleton.bones.filter((b) => b.parent === p.bone.id && shown(b.id));
  const slots = () => doc().skeleton.slots.filter((s) => s.bone === p.bone.id && shown(s.id));
  const sel = () => selection();
  const has = () => children().length + slots().length > 0;
  const boneSelected = () => (sel()?.kind === "bone" && sel()!.id === p.bone.id) || multiBones().includes(p.bone.id);
  return (
    <div class="tnode">
      <div class="tree-row" ref={(el) => scrollWhenSelected(el, boneSelected)} classList={{ selected: boneSelected(), "vis-off": visOf(p.bone.id) !== "shown", "agent-flash": agentFlash(p.bone.id) }} onClick={(e) => pick("bone", p.bone.id, e)}>
        <Twisty id={p.bone.id} has={has()} subtree={() => subtreeIds(p.bone.id)} />
        <span class="icon bone-icon"><Icon name="bone" /></span> <Name text={p.bone.name} />
        <LockBtn id={p.bone.id} name={p.bone.name} inherited={() => boneLocked(p.bone.id)} />
        <EyeBtn id={p.bone.id} name={p.bone.name} />
      </div>
      <Show when={has() && isOpen(p.bone.id)}>
        <div class="tchildren">
          <Foldered kind="slot" scope={p.bone.id} items={slots} tree forceOpen={() => !!query()}>
            {(s) => <SlotNode s={s} />}
          </Foldered>
          <For each={children()}>{(c) => <BoneNode bone={c} />}</For>
        </div>
      </Show>
    </div>
  );
}


function SlotNode(p: { s: SlotData }) {
  const s = p.s;
  const sel = () => selection();
  const atts = () => slotAttachments(doc(), s.id, shownSkinId()).filter((a) => shown(`${s.id}/${a.name}`) || (!!searchHits() && matches(s.name)));
  const slotSelected = () => sel()?.kind === "slot" && sel()!.id === s.id && !(sel() as { attachment?: string }).attachment;
  const sounds = () => slotSounds(s.id);
  return (
    <div class="tnode">
      <div
        {...draggableItem("slot", s.id, s.bone)}
        class="tree-row slot-row"
        ref={(el) => scrollWhenSelected(el, slotSelected)}
        classList={{ selected: selectedSlotIds().includes(s.id), "vis-off": visOf(s.id) !== "shown", "agent-flash": agentFlash(s.id) }}
        onClick={(e) => pick("slot", s.id, e)}
      >
        <Twisty id={s.id} has={atts().length + sounds().length > 0} />
        <span class="icon"><Icon name="slot" /></span> <Name text={s.name} />
        <span class="muted"> {s.attachment ? `· ${s.attachment}` : "· hidden"}</span>
        <LockBtn id={s.id} name={s.name} inherited={() => slotLocked(s.id)} />
        <EyeBtn id={s.id} name={s.name} />
      </div>
      <Show when={sounds().length > 0 && isOpen(s.id)}>
        <div class="tchildren">
          <For each={sounds()}>
            {(snd) => (
              <div class="tnode">
    <div
      class="tree-row sound-row"
      classList={{ selected: sel()?.kind === "sound" && sel()!.id === snd.id }}
      title="Played by this slot's listeners: click to edit the sound"
      onClick={() => setSelection({ kind: "sound", id: snd.id })}
    >
      <span class="icon"><Icon name="sound" /></span> {snd.name}
      <span class="muted"> · sound</span>
    </div>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={atts().length > 0 && isOpen(s.id)}>
        <div class="tchildren">
          <For each={atts()}>
            {(a) => (
              <div class="tnode">
    <div
      class="tree-row att-row"
      ref={(el) => scrollWhenSelected(el, () => sel()?.kind === "slot" && sel()!.id === s.id && (sel() as { attachment?: string }).attachment === a.name)}
      classList={{ selected: sel()?.kind === "slot" && sel()!.id === s.id && (sel() as { attachment?: string }).attachment === a.name }}
      title={a.skin.id === doc().skeleton.skins[0].id ? "In the default skin" : `In skin “${a.skin.name}”${a.overrides ? " (overrides the default skin)" : ""}`}
      onClick={() => setSelection({ kind: "slot", id: s.id, attachment: a.name })}
    >
      <span class="icon"><Icon name={ATTACHMENT_ICONS[a.attachment.type] ?? "image"} /></span> <Name text={a.name} />
      <Show when={a.attachment.type === "sequence"} fallback={<Thumb image={(a.attachment as { image?: string }).image} />}>
        <SequenceThumb slotId={s.id} att={a.attachment as SequenceAttachment} />
      </Show>
      <Show when={a.skin.id !== doc().skeleton.skins[0].id}>
        <span class="skin-badge">{a.skin.name}</span>
      </Show>
    </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

/** Open the collapsed ancestors of the selected bone or slot, so selecting in the viewport shows it in the tree. */
/** "3 matches" / "no match" for the search box. */
function searchCount(): string {
  const d = doc();
  let n = 0;
  for (const b of d.skeleton.bones) if (matches(b.name)) n++;
  for (const sl of d.skeleton.slots) {
    if (matches(sl.name)) n++;
    n += slotAttachments(d, sl.id, shownSkinId()).filter((a) => matches(a.name)).length;
  }
  return n ? `${n} match${n === 1 ? "" : "es"}` : "no match";
}
/** Enter in the search box: select the first match (bones first, then slots, then attachments). */
function selectFirstHit() {
  const d = doc();
  const b = d.skeleton.bones.find((x) => matches(x.name));
  if (b) return setSelection({ kind: "bone", id: b.id });
  const sl = d.skeleton.slots.find((x) => matches(x.name));
  if (sl) return setSelection({ kind: "slot", id: sl.id });
  for (const x of d.skeleton.slots) {
    const a = slotAttachments(d, x.id, shownSkinId()).find((y) => matches(y.name));
    if (a) return setSelection({ kind: "slot", id: x.id, attachment: a.name });
  }
}

function useRevealSelection() {
  createEffect(() => {
    const sel = selection();
    if (!sel || (sel.kind !== "bone" && sel.kind !== "slot")) return;
    const d = doc();
    const open: string[] = [];
    let boneId: string | undefined;
    if (sel.kind === "slot") {
      const slot = d.skeleton.slots.find((x) => x.id === sel.id);
      boneId = slot?.bone;
      if ((sel as { attachment?: string }).attachment && slot) open.push(slot.id);
      if (boneId) open.push(boneId);
    } else boneId = d.skeleton.bones.find((b) => b.id === sel.id)?.parent ?? undefined;
    for (let b = d.skeleton.bones.find((x) => x.id === boneId); b; b = d.skeleton.bones.find((x) => x.id === b!.parent)) open.push(b.id);
    // Untracked: collapsing an ancestor by hand must not reopen it right away.
    untrack(() => {
      if (open.some((id) => isCollapsed(id))) setNodes(open, false);
    });
  });
}

function SkinsSection() {
  const skins = () => doc().skeleton.skins;
  const nextName = (base: string) => {
    let i = 1;
    while (skins().some((k) => k.name === `${base}${i}`)) i++;
    return `${base}${i}`;
  };
  const newSkin = async (from?: { id: string; name: string }) => {
    const name = await askText({
      title: from ? `Duplicate skin “${from.name}”` : "New skin",
      message: from ? undefined : "A skin is an alternative set of attachments, e.g. an outfit.",
      value: from ? `${from.name} copy` : nextName("skin"),
      confirmLabel: from ? "Duplicate" : "Create",
      validate: uniqueName(skins().map((k) => k.name)),
    });
    if (!name) return;
    const r = (from ? apply("duplicateSkin", { skin: from.id, name }) : apply("addSkin", { name })) as { id: string } | undefined;
    if (r) setActiveSkinId(r.id);
  };
  const rename = async (id: string, current: string) => {
    const name = await askText({ title: "Rename skin", value: current, confirmLabel: "Rename", validate: uniqueName(skins().map((k) => k.name), current) });
    if (name && name !== current) apply("renameSkin", { skin: id, name });
  };
  return (
    <Section
      title="Skins"
      actions={
        <>
          <button title="New folder for skins" onClick={() => void newFolder("skin")}><Icon name="folderPlus" /></button>
          <button title="New empty skin" onClick={() => newSkin()}><Icon name="add" /></button>
        </>
      }
    >
      <Foldered kind="skin" items={skins}>
        {(k) => {
          const i = () => (skins()[0]?.id === k.id ? 0 : 1);
          // The store mutates skins in place, so read through doc() to re-render on every change.
          const name = () => (doc(), k.name);
          const count = () => (doc(), Object.values(k.attachments).reduce((n, m) => n + Object.keys(m).length, 0));
          return (
            <div
              class="tree-row"
              classList={{ selected: i() === 0 ? !shownSkinId() : activeSkinId() === k.id, "in-set": !!activeSkinSet()?.skins.includes(k.id) }}
              title={i() === 0 ? "Default skin: attachments every skin shares" : "Click to show · double-click to rename"}
              onClick={() => setActiveSkinId(i() === 0 ? null : k.id)}
              onDblClick={() => i() > 0 && rename(k.id, name())}
            >
              <span class="icon"><Icon name={(i() === 0 ? !shownSkinId() : activeSkinId() === k.id) ? "circleDot" : "circle"} /></span> {name()}
              <span class="muted" title="Attachments in this skin"> {count()}</span>
              <span class="row-actions">
                <Show when={mode() === "animate" && currentAnimation()}>
                  <button
                    class="row-btn"
                    title={i() === 0 ? "Key: back to the game's skin at the playhead" : `Key: switch to “${name()}” at the playhead`}
                    onClick={(e) => {
                      e.stopPropagation();
                      // Rounded down: a switch key just after the playhead wouldn't show at it.
                      const at = Math.floor(time() * 1e4 + 1e-6) / 1e4;
                      setKeysExtending({ animation: currentAnimation()!.id, target: "skin", keys: [{ time: at, value: i() === 0 ? null : k.id, curve: "stepped" }] });
                    }}
                  >
                    <Icon name="key" />
                  </button>
                </Show>
                <button class="row-btn" title="Duplicate" onClick={(e) => { e.stopPropagation(); newSkin(k); }}><Icon name="copy" /></button>
                <Show when={i() > 0}>
                  <button class="row-btn" title="Rename" onClick={(e) => { e.stopPropagation(); rename(k.id, name()); }}><Icon name="rename" /></button>
                  <button class="row-btn" title="Delete" onClick={(e) => { e.stopPropagation(); void askConfirm({ title: `Delete skin “${name()}”?`, message: "Its attachments are removed too. You can undo this.", confirmLabel: "Delete", danger: true }).then((ok) => ok && apply("deleteSkin", { skin: k.id })); }}><Icon name="trash" /></button>
                </Show>
              </span>
            </div>
          );
        }}
      </Foldered>
      <SkinSetsList />
      <Show when={!activeSkinSet()} fallback={<div class="hint pad">Showing the skins of “{activeSkinSet()!.name}” together. New attachments go into the default skin; click one of its skins to add to that skin.</div>}>
      <Show when={activeSkin()} fallback={<div class="hint pad">Add a skin for each outfit. Attachments you add while it is active go into it.</div>}>
        <div class="hint pad">
          New attachments go into “{activeSkin()!.name}”. Copy a default attachment into it from the Inspector to override it.
        </div>
      </Show>
      </Show>
    </Section>
  );
}

/**
 * Skin sets: skins shown together. Click a set to show it; while it is shown, its skins can be toggled in or out
 * below it (a later skin wins where two have the same attachment).
 */
function SkinSetsList() {
  const sets = () => doc().skeleton.skinSets ?? [];
  const skins = () => doc().skeleton.skins.slice(1);
  const names = () => [...doc().skeleton.skins.map((k) => k.name), ...sets().map((k) => k.name)];
  const newSet = async () => {
    const first = activeSkin() ?? skins()[0];
    if (!first) return;
    let i = 1;
    while (names().includes(`set${i}`)) i++;
    const name = await askText({
      title: "New skin set",
      message: "A skin set shows several skins together (a hat skin with a coat skin…). Games and skin keys set it like a skin.",
      value: `set${i}`,
      confirmLabel: "Create",
      validate: uniqueName(names()),
    });
    if (!name) return;
    const r = apply("addSkinSet", { name, skins: [first.id] }) as { id: string } | undefined;
    if (r) setActiveSkinId(r.id);
  };
  const toggle = (set: { id: string; skins: string[] }, skin: string) => {
    const has = set.skins.includes(skin);
    if (has && set.skins.length === 1) return void askConfirm({ title: "Delete this skin set?", message: "It has no other skin. You can undo this.", confirmLabel: "Delete", danger: true }).then((ok) => ok && apply("deleteSkinSet", { skinSet: set.id }));
    apply("updateSkinSet", { skinSet: set.id, skins: has ? set.skins.filter((x) => x !== skin) : [...set.skins, skin] });
  };
  const rename = async (set: { id: string; name: string }) => {
    const name = await askText({ title: "Rename skin set", value: set.name, confirmLabel: "Rename", validate: uniqueName(names(), set.name) });
    if (name && name !== set.name) apply("updateSkinSet", { skinSet: set.id, name });
  };
  return (
    <Show when={skins().length}>
      <div class="tree-subhead">
        <span>Skin sets</span>
        <button class="row-btn" title="New skin set: skins shown together" onClick={() => void newSet()}><Icon name="add" /></button>
      </div>
      <For each={sets()}>
        {(set) => {
          const shown = () => activeSkinId() === set.id;
          const label = () => (doc(), set.skins.map((id) => skins().find((k) => k.id === id)?.name ?? "?").join(" + "));
          return (
            <>
              <div class="tree-row" classList={{ selected: shown() }} title="Click to show these skins together · double-click to rename" onClick={() => setActiveSkinId(set.id)} onDblClick={() => void rename(set)}>
                <span class="icon"><Icon name={shown() ? "circleDot" : "circle"} /></span> {(doc(), set.name)}
                <span class="muted"> {label()}</span>
                <span class="row-actions">
                  <Show when={mode() === "animate" && currentAnimation()}>
                    <button
                      class="row-btn"
                      title={`Key: switch to “${set.name}” at the playhead`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const at = Math.floor(time() * 1e4 + 1e-6) / 1e4;
                        setKeysExtending({ animation: currentAnimation()!.id, target: "skin", keys: [{ time: at, value: set.id, curve: "stepped" }] });
                      }}
                    >
                      <Icon name="key" />
                    </button>
                  </Show>
                  <button class="row-btn" title="Rename" onClick={(e) => { e.stopPropagation(); void rename(set); }}><Icon name="rename" /></button>
                  <button class="row-btn" title="Delete (its skins stay)" onClick={(e) => { e.stopPropagation(); apply("deleteSkinSet", { skinSet: set.id }); }}><Icon name="trash" /></button>
                </span>
              </div>
              <Show when={shown()}>
                <div class="skin-set-members">
                  <For each={skins()}>
                    {(k) => {
                      const at = () => (doc(), set.skins.indexOf(k.id));
                      return (
                        <button class="chip" classList={{ on: at() >= 0 }} title={at() >= 0 ? `In the set (${at() + 1} of ${set.skins.length}; later skins win). Click to take it out` : "Click to add it to the set (on top)"} onClick={() => toggle(set, k.id)}>
                          {(doc(), k.name)}
                          <Show when={at() >= 0}><span class="muted"> {at() + 1}</span></Show>
                        </button>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </>
          );
        }}
      </For>
    </Show>
  );
}

type ConstraintKind = "ik" | "transform" | "path" | "physics" | "slider";
const constraintItems = () => {
  const sk = doc().skeleton;
  return [...sk.ik, ...sk.transform, ...sk.path, ...sk.physics, ...(sk.sliders ?? [])] as { id: string; name: string; folder?: string }[];
};
function constraintKind(id: string): ConstraintKind {
  const sk = doc().skeleton;
  if (sk.ik.some((c) => c.id === id)) return "ik";
  if (sk.transform.some((c) => c.id === id)) return "transform";
  if (sk.path.some((c) => c.id === id)) return "path";
  if (sk.physics.some((c) => c.id === id)) return "physics";
  return "slider";
}
function ConstraintRow(p: { c: { id: string; name: string } }) {
  const kind = () => constraintKind(p.c.id);
  const slider = () => doc().skeleton.sliders?.find((x) => x.id === p.c.id);
  return (
    <div class="tree-row" classList={{ selected: selection()?.kind === kind() && selection()!.id === p.c.id }} onClick={() => setSelection({ kind: kind(), id: p.c.id })}>
      <span class="icon"><Icon name={CONSTRAINT_ICON[kind()]} /></span> {(doc(), p.c.name)}
      <Show when={slider()}>
        <span class="muted"> · {doc().animations.find((a) => a.id === slider()!.animation)?.name ?? "?"}</span>
      </Show>
    </div>
  );
}

function EventsSection() {
  const newEvent = async () => {
    const name = await askText({
      title: "New event",
      message: "Events are keyed in animations and fired by listeners; scripts, the host app and sounds react to them.",
      value: `event${doc().events.length + 1}`,
      confirmLabel: "Create",
      validate: uniqueName(doc().events.map((e) => e.name)),
    });
    if (name) apply("addEvent", { name });
  };
  return (
    <Section
      title="Events"
      actions={
        <>
          <button title="New folder for events" onClick={() => void newFolder("event")}><Icon name="folderPlus" /></button>
          <button title="New event" onClick={newEvent}><Icon name="add" /></button>
        </>
      }
    >
      <Foldered kind="event" items={() => doc().events} fallback={<div class="muted pad">No events yet</div>}>
        {(e) => (
          <div class="tree-row" title={`int ${e.int} · float ${e.float}${e.string ? ` · “${e.string}”` : ""}${e.audio ? " · plays a sound" : ""}`}>
            <span class="icon"><Icon name="event" /></span> {(doc(), e.name)}
            <Show when={e.audio}>
              <span class="muted" title="Plays a sound"> <Icon name="sound" size={12} /></span>
            </Show>
          </div>
        )}
      </Foldered>
    </Section>
  );
}

export function Hierarchy() {
  useRevealSelection();
  const roots = () => doc().skeleton.bones.filter((b) => b.parent === null);
  const newAnimation = async () => {
    const name = await askText({
      title: "New animation",
      value: `anim${doc().animations.length + 1}`,
      confirmLabel: "Create",
      validate: uniqueName(doc().animations.map((a) => a.name)),
    });
    if (!name) return;
    const r = apply("createAnimation", { name }) as { id: string } | undefined;
    if (r) {
      setAnimationId(r.id);
      setMode("animate");
      showPanel("timeline");
      setTime(0);
    }
  };
  const newSM = async () => {
    const name = await askText({
      title: "New state machine",
      message: "State machines make the rig interactive: inputs, states and transitions.",
      value: `State Machine ${doc().stateMachines.length + 1}`,
      confirmLabel: "Create",
      validate: uniqueName(doc().stateMachines.map((s) => s.name)),
    });
    if (!name) return;
    const r = apply("createStateMachine", { name }) as { id: string } | undefined;
    if (r) {
      setStateMachineId(r.id);
      showPanel("statemachine");
    }
  };
  return (
    <div class="panel hierarchy">
      <Section
        title="Skeleton"
        actions={
          <>
          <Show when={mode() === "animate"}>
            <button
              classList={{ active: keyedOnly() }}
              title={keyedOnly() ? "Show every bone and slot again" : "Show only the bones and slots this animation keys"}
              onClick={() => setKeyedOnly(!keyedOnly())}
            >
              <Icon name="keyedOnly" />
            </button>
          </Show>
          <button classList={{ active: isIsolated() }} title={isIsolated() ? "Show all again (Shift+H)" : "Show only the selected parts and bones (Shift+H)"} onClick={toggleIsolateSelection}>
            <Icon name="isolate" />
          </button>
          <button title="Expand every bone, slot and folder" onClick={() => { setCollapsedNodes(new Set<string>()); setAllFolders("slot", false); }}>
            <Icon name="expandAll" />
          </button>
          <button title="Collapse every bone, slot and folder" onClick={() => { setNodes(allParentIds(), true); setAllFolders("slot", true, doc().skeleton.bones.flatMap((b) => allFolderPaths(doc().skeleton.slots.filter((x) => x.bone === b.id), "slot", b.id))); }}>
            <Icon name="collapseAll" />
          </button>
          <button
            title="New slot folder under the selected bone (drag slots onto it)"
            onClick={() => {
              const b = selectedBoneId() ?? doc().skeleton.bones[0].id;
              setNodes([b], false);
              void newFolder("slot", b, undefined, `New slot folder in “${doc().skeleton.bones.find((x) => x.id === b)?.name ?? "bone"}”`);
            }}
          >
            <Icon name="folderPlus" />
          </button>
          <button
            title="Add child bone to selection"
            onClick={() => {
              const r = apply("addBone", { parent: selectedBoneId() ?? doc().skeleton.bones[0].id, x: 50, length: 50 }) as { id: string } | undefined;
              if (r) setSelection({ kind: "bone", id: r.id });
            }}
          >
            <Icon name="add" />
          </button>
          </>
        }
      >
        <div class="tree-search">
          <input
            type="search"
            placeholder="Search bones, slots, attachments"
            aria-label="Search the skeleton"
            value={treeQuery()}
            onInput={(e) => setTreeQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") setTreeQuery("");
              else if (e.key === "Enter") selectFirstHit();
            }}
          />
          <Show when={query()}>
            <span class="muted small">{searchCount()}</span>
          </Show>
        </div>
        <div class="tree">
          <For each={roots().filter((b) => shown(b.id))}>{(b) => <BoneNode bone={b} />}</For>
          <Show when={query() && searchCount() === "no match"}>
            <div class="muted pad">Nothing named “{treeQuery().trim()}”.</div>
          </Show>
          <Show when={keyedHits()?.size === 0}>
            <div class="muted pad">This animation has no keys yet.</div>
          </Show>
        </div>
      </Section>
      <Show when={doc().skeleton.ik.length + doc().skeleton.transform.length + doc().skeleton.path.length + doc().skeleton.physics.length + (doc().skeleton.sliders?.length ?? 0) > 0}>
        <Section title="Constraints" actions={<button title="New folder for constraints" onClick={() => void newFolder("constraint")}><Icon name="folderPlus" /></button>}>
          <Foldered kind="constraint" items={constraintItems}>
            {(c) => <ConstraintRow c={c} />}
          </Foldered>
        </Section>
      </Show>
      <SkinsSection />
      <Section title="Images">
        <For each={doc().images} fallback={<div class="muted pad">Drop PNGs on the viewport or use + Image</div>}>
          {(img) => (
            <div class="tree-row" classList={{ selected: selection()?.kind === "image" && selection()!.id === img.id }} onClick={() => setSelection({ kind: "image", id: img.id })}>
              <span class="icon"><Icon name="image" /></span> {img.name} <span class="muted">{img.width}×{img.height}</span>
            </div>
          )}
        </For>
      </Section>
      <AudioSection />
      <FontsSection />
      <Section
        title="Animations"
        actions={
          <>
            <button title="New folder for animations" onClick={() => void newFolder("animation")}><Icon name="folderPlus" /></button>
            <button title="New animation" onClick={newAnimation}><Icon name="add" /></button>
          </>
        }
      >
        <Foldered kind="animation" items={() => doc().animations} fallback={<div class="muted pad">No animations yet</div>}>
          {(a) => (
            <div
              class="tree-row"
              classList={{ selected: animationId() === a.id }}
              onClick={() => {
                setAnimationId(a.id);
                setMode("animate");
                showPanel("timeline");
              }}
              title="Double-click to rename"
              onDblClick={async () => {
                const name = await askText({
                  title: "Rename animation",
                  value: a.name,
                  confirmLabel: "Rename",
                  validate: uniqueName(doc().animations.map((x) => x.name), a.name),
                });
                if (name && name !== a.name) apply("updateAnimation", { animation: a.id, name });
              }}
            >
              <span class="icon" style={a.color ? { color: a.color } : {}}><Icon name="animation" /></span> <span classList={{ muted: a.export === false }}>{a.name}</span>
              <Show when={a.export === false}>
                <span class="skin-badge" title="Not exported unless picked in the export dialog">no export</span>
              </Show>
              <button class="row-del" title="Delete" onClick={(e) => { e.stopPropagation(); void askConfirm({ title: `Delete animation "${a.name}"?`, message: "Its keys are removed and state machine states that play it are left empty. You can undo this.", confirmLabel: "Delete", danger: true }).then((ok) => ok && apply("deleteAnimation", { animation: a.id })); }}><Icon name="trash" /></button>
            </div>
          )}
        </Foldered>
      </Section>
      <PosesSection />
      <EventsSection />
      <Section
        title="State machines"
        actions={
          <>
            <button title="New folder for state machines" onClick={() => void newFolder("stateMachine")}><Icon name="folderPlus" /></button>
            <button title="New state machine" onClick={newSM}><Icon name="add" /></button>
          </>
        }
      >
        <Foldered kind="stateMachine" items={() => doc().stateMachines} fallback={<div class="muted pad">Add one to make it interactive</div>}>
          {(s) => (
            <div
              class="tree-row"
              classList={{ selected: stateMachineId() === s.id }}
              onClick={() => {
                setStateMachineId(s.id);
                showPanel("statemachine");
              }}
            >
              <span class="icon"><Icon name="stateMachine" /></span> {s.name}
              <button class="row-del" title="Delete" onClick={(e) => { e.stopPropagation(); void askConfirm({ title: `Delete state machine "${s.name}"?`, message: "Its inputs, states, transitions and listeners are removed. You can undo this.", confirmLabel: "Delete", danger: true }).then((ok) => ok && apply("deleteStateMachine", { stateMachine: s.id })); }}><Icon name="trash" /></button>
            </div>
          )}
        </Foldered>
      </Section>
      <StatsSection />
    </div>
  );
}
