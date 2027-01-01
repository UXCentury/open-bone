import { type AnimationData, type Curve, animationDuration, evalCurve } from "@openbone/core";
import { type FiredEvent, type MixLink, applyAdditive, applyAnimation, eventsBetween, inheritKeyed, localTime, splitBoneTimelines } from "./animation.ts";
import { type AudioCommand, AudioDirector, playAudioKeys } from "./audio.ts";
import { Emitter } from "./emitter.ts";
import type { AnimationStateState, TrackEntryState } from "./playback-state.ts";
import type { Skeleton } from "./skeleton.ts";

let entryCounter = 0;

export class TrackEntry {
  /** Owner id for the sounds this entry starts. */
  readonly uid = `entry_${++entryCounter}`;
  /** Total elapsed time on this entry (seconds, unwrapped). */
  time = 0;
  prevTime = -1e-6;
  speed = 1;
  alpha = 1;
  /** The entry this one is fading in over (which may itself still be fading in over an older one). */
  mixingFrom: TrackEntry | null = null;
  mixTime = 0;
  mixDuration = 0;
  /** How the fade-in weight eases over `mixDuration`: "linear" or a bezier `[cx1, cy1, cx2, cy2]` like key curves. */
  mixCurve: Curve = "linear";
  completedLoops = 0;
  /**
   * Add this entry's change from the setup pose on top of the tracks below instead of replacing their pose: bone
   * x, y, rotation, scale and shear add (times `alpha`); other keys (colours, attachments, constraint values) blend in
   * by `alpha` as on any track. A fade on the track mixes the additive poses of its entries; this entry's flag decides
   * for the whole fade. Useful for breathing, a recoil or a head turn over any base animation.
   */
  additive = false;
  constructor(
    public animation: AnimationData,
    public loop: boolean,
  ) {}
  get duration() {
    return animationDuration(this.animation);
  }
  get localTime() {
    return localTime(this.animation, this.time, this.loop);
  }
  get isComplete() {
    return !this.loop && this.time >= this.duration;
  }
  /** The eased fade-in weight, 0..1 (1 once the fade is over or when there is none). */
  get mixWeight() {
    if (!this.mixingFrom) return 1;
    // Clamped: an overshooting curve (backOut) mustn't push the mix past either pose.
    return Math.min(1, Math.max(0, evalCurve(this.mixCurve, Math.min(1, this.mixTime / (this.mixDuration || 1)))));
  }
}

/** Interrupted fades kept fading out at most this deep; older ones are dropped. */
const MAX_MIX_CHAIN = 8;

function trimChain(e: TrackEntry) {
  let n = e;
  for (let depth = 1; n.mixingFrom; depth++, n = n.mixingFrom)
    if (depth >= MAX_MIX_CHAIN) {
      n.mixingFrom = null;
      break;
    }
}

type Events = {
  event: [FiredEvent, number];
  start: [TrackEntry, number];
  complete: [TrackEntry, number];
  audio: [AudioCommand];
};

/** Plays animations on numbered tracks with cross-fading. Higher tracks layer on top. */
export class AnimationState extends Emitter<Events> {
  tracks: (TrackEntry | null)[] = [];
  queue: { track: number; entry: TrackEntry; delay: number; mix: number }[] = [];
  defaultMix = 0.2;
  /** Curve new fades use unless one is given: "linear" or a bezier `[cx1, cy1, cx2, cy2]`. */
  defaultMixCurve: Curve = "linear";
  /** Sounds started by audio keys and event audio. Looping ones stop when their entry ends or is replaced. */
  readonly audio: AudioDirector;

  constructor(public skeleton: Skeleton) {
    super();
    this.audio = new AudioDirector(skeleton.doc, (c) => this.emit("audio", c));
  }

  private endEntry(e: TrackEntry | null | undefined, fade = 0) {
    if (e) this.audio.stopOwner(e.uid, fade);
  }

  private resolve(anim: string | AnimationData): AnimationData {
    if (typeof anim !== "string") return anim;
    const a = this.skeleton.doc.animations.find((x) => x.id === anim || x.name === anim);
    if (!a) throw new Error(`Animation "${anim}" not found`);
    return a;
  }

  /**
   * Play an animation on a track, fading from what it plays now over `mix` seconds with `curve`. A fade that is still
   * running keeps fading out underneath, so interrupting a fade doesn't pop.
   */
  setAnimation(track: number, anim: string | AnimationData, loop = true, mix = this.defaultMix, curve: Curve = this.defaultMixCurve): TrackEntry {
    const entry = new TrackEntry(this.resolve(anim), loop);
    const cur = this.tracks[track];
    this.endEntry(cur, mix);
    entry.mixCurve = curve;
    if (cur && mix > 0) {
      entry.mixingFrom = cur;
      entry.mixDuration = mix;
      trimChain(entry);
    }
    this.tracks[track] = entry;
    this.queue = this.queue.filter((q) => q.track !== track);
    this.emit("start", entry, track);
    return entry;
  }

  /** Queue an animation to start after the current one completes (non-looping) or after `delay` seconds. */
  addAnimation(track: number, anim: string | AnimationData, loop = true, delay = 0, mix = this.defaultMix, curve: Curve = this.defaultMixCurve): TrackEntry {
    const entry = new TrackEntry(this.resolve(anim), loop);
    entry.mixCurve = curve;
    if (!this.tracks[track]) {
      this.tracks[track] = entry;
      this.emit("start", entry, track);
    } else this.queue.push({ track, entry, delay, mix });
    return entry;
  }

  clearTrack(track: number) {
    this.endEntry(this.tracks[track]);
    this.tracks[track] = null;
  }

  /** Stop every track and every sound. */
  clearTracks() {
    this.tracks = [];
    this.queue = [];
    this.audio.stopAll();
  }

  update(dt: number) {
    this.audio.update(dt);
    this.tracks.forEach((e, track) => {
      if (!e) return;
      e.prevTime = e.time > 0 ? e.time : Math.min(e.prevTime, e.time); // keeps -1e-6 on the first step so keys at 0 fire
      e.time += dt * e.speed;
      // Every fade in the chain keeps running; a finished fade lets go of everything under it.
      for (let n: TrackEntry | null = e; n?.mixingFrom; n = n.mixingFrom) {
        const from = n.mixingFrom;
        from.prevTime = from.time;
        from.time += dt * from.speed;
        n.mixTime += dt;
        if (n.mixTime >= n.mixDuration) n.mixingFrom = null;
      }
      // No time passed: nothing was crossed (keys at 0 fire on the first real step, not twice).
      if (dt > 0) {
        playAudioKeys(this.audio, e.animation, e.prevTime, e.time, e.loop, e.uid);
        for (const ev of eventsBetween(this.skeleton.doc, e.animation, e.prevTime, e.time, e.loop)) {
          if (ev.audio) this.audio.play(ev.audio, { volume: ev.volume, owner: e.uid, source: `event:${ev.name}` });
          this.emit("event", ev, track);
        }
      }
      const d = e.duration;
      if (d > 0) {
        const loops = Math.floor(e.time / d);
        if (e.loop ? loops > e.completedLoops : e.prevTime < d && e.time >= d) {
          e.completedLoops = loops;
          this.emit("complete", e, track);
          if (!e.loop) this.endEntry(e);
        }
      }
      const q = this.queue.find((x) => x.track === track);
      if (q && (q.delay > 0 ? e.time >= q.delay : e.isComplete || (e.loop && d > 0 && e.time >= d))) {
        this.queue.splice(this.queue.indexOf(q), 1);
        this.endEntry(e, q.mix);
        q.entry.mixingFrom = e;
        q.entry.mixDuration = q.mix;
        trimChain(q.entry);
        this.tracks[track] = q.entry;
        this.emit("start", q.entry, track);
      }
    });
  }

  /** A snapshot of the tracks, their fades and the queue (see PlaybackState). */
  saveState(): AnimationStateState {
    const entry = (e: TrackEntry): TrackEntryState => ({
      animation: e.animation.id,
      loop: e.loop,
      time: e.time,
      prevTime: e.prevTime,
      speed: e.speed,
      alpha: e.alpha,
      mixTime: e.mixTime,
      mixDuration: e.mixDuration,
      mixCurve: e.mixCurve,
      completedLoops: e.completedLoops,
      ...(e.additive ? { additive: true } : {}),
      mixingFrom: e.mixingFrom ? entry(e.mixingFrom) : null,
    });
    return {
      defaultMix: this.defaultMix,
      defaultMixCurve: this.defaultMixCurve,
      tracks: this.tracks.map((e) => (e ? entry(e) : null)),
      queue: this.queue.map((q) => ({ track: q.track, entry: entry(q.entry), delay: q.delay, mix: q.mix })),
    };
  }

  /** Put back a snapshot from `saveState`. Sounds already playing are left to the host; none are started. */
  restoreState(st: AnimationStateState) {
    const entry = (s: TrackEntryState): TrackEntry => {
      const e = new TrackEntry(this.resolve(s.animation), s.loop);
      e.time = s.time;
      e.prevTime = s.prevTime;
      e.speed = s.speed;
      e.alpha = s.alpha;
      e.mixTime = s.mixTime;
      e.mixDuration = s.mixDuration;
      e.mixCurve = s.mixCurve;
      e.completedLoops = s.completedLoops;
      e.additive = !!s.additive;
      e.mixingFrom = s.mixingFrom ? entry(s.mixingFrom) : null;
      return e;
    };
    this.defaultMix = st.defaultMix;
    this.defaultMixCurve = st.defaultMixCurve;
    this.tracks = st.tracks.map((t) => (t ? entry(t) : null));
    this.queue = st.queue.map((q) => ({ track: q.track, entry: entry(q.entry), delay: q.delay, mix: q.mix }));
  }

  apply(sk: Skeleton = this.skeleton) {
    for (const e of this.tracks) {
      if (!e) continue;
      // The chain of fades, newest first; applied oldest first, each over the ones before it (see MixChain).
      const chain: TrackEntry[] = [];
      for (let n: TrackEntry | null = e; n; n = n.mixingFrom) chain.push(n);
      const play = (part: (a: AnimationData) => AnimationData, alpha: number) => {
        if (chain.length === 1) {
          applyAnimation(sk, part(e.animation), e.localTime, alpha);
          return;
        }
        const links: MixLink[] = chain.map((n) => ({ animations: [part(n.animation)], weight: n.mixWeight }));
        for (let i = chain.length - 1; i >= 0; i--)
          applyAnimation(sk, part(chain[i].animation), chain[i].localTime, alpha, { newer: links.slice(0, i), weight: links[i].weight });
      };
      if (!e.additive) {
        play((a) => a, e.alpha);
        continue;
      }
      // Additive: the chain poses the bones from the setup pose and that change is added; the rest blends by alpha.
      const inherit = new Set<string>();
      for (const n of chain) for (const id of inheritKeyed(n.animation, n.localTime)) inherit.add(id);
      applyAdditive(sk, e.alpha, () => play((a) => splitBoneTimelines(a)[0], 1), inherit);
      play((a) => splitBoneTimelines(a)[1], e.alpha);
    }
  }
}
