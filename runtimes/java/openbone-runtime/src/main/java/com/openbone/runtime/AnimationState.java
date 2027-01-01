package com.openbone.runtime;

import com.openbone.runtime.data.AnimationData;
import com.openbone.runtime.data.Curve;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

/** Plays animations on numbered tracks with cross-fading; higher tracks layer on top (runtime/animation-state.ts). */
public final class AnimationState {
  /** Receives animation state events. */
  public interface Listener {
    default void event(FiredEvent e, int track) {}

    default void start(TrackEntry entry, int track) {}

    default void complete(TrackEntry entry, int track) {}

    default void audio(AudioCommand c) {}
  }

  private static final class Queued {
    final int track;
    final TrackEntry entry;
    final double delay, mix;

    Queued(int track, TrackEntry entry, double delay, double mix) {
      this.track = track;
      this.entry = entry;
      this.delay = delay;
      this.mix = mix;
    }
  }

  public final Skeleton skeleton;
  public final List<TrackEntry> tracks = new ArrayList<>();
  private final List<Queued> queue = new ArrayList<>();
  public double defaultMix = 0.2;
  /** Curve new fades use unless one is given: linear or a bezier. */
  public Curve defaultMixCurve = Curve.LINEAR;
  public final AudioDirector audio;
  /** Interrupted fades kept fading out at most this deep; older ones are dropped. */
  private static final int MAX_MIX_CHAIN = 8;
  private final List<Listener> listeners = new CopyOnWriteArrayList<>();

  public AnimationState(Skeleton skeleton) {
    this.skeleton = skeleton;
    audio = new AudioDirector(skeleton.doc, c -> {
      for (Listener l : listeners) l.audio(c);
    });
  }

  public void addListener(Listener l) {
    listeners.add(l);
  }

  public void removeListener(Listener l) {
    listeners.remove(l);
  }

  private void endEntry(TrackEntry e, double fade) {
    if (e != null) audio.stopOwner(e.uid, fade, false);
  }

  private AnimationData resolve(String anim) {
    AnimationData a = skeleton.doc.findAnimation(anim);
    if (a == null) throw new IllegalArgumentException("Animation \"" + anim + "\" not found");
    return a;
  }

  private TrackEntry get(int track) {
    return track < tracks.size() ? tracks.get(track) : null;
  }

  private void put(int track, TrackEntry e) {
    while (tracks.size() <= track) tracks.add(null);
    tracks.set(track, e);
  }

  private static void trimChain(TrackEntry e) {
    TrackEntry n = e;
    for (int depth = 1; n.mixingFrom != null; depth++, n = n.mixingFrom)
      if (depth >= MAX_MIX_CHAIN) {
        n.mixingFrom = null;
        break;
      }
  }

  public TrackEntry setAnimation(int track, String anim, boolean loop) {
    return setAnimation(track, resolve(anim), loop, defaultMix);
  }

  /** {@link #setAnimation(int, AnimationData, boolean, double, Curve)} by animation name or id. */
  public TrackEntry setAnimation(int track, String anim, boolean loop, double mix) {
    return setAnimation(track, resolve(anim), loop, mix, defaultMixCurve);
  }

  /** {@link #setAnimation(int, AnimationData, boolean, double, Curve)} by animation name or id. */
  public TrackEntry setAnimation(int track, String anim, boolean loop, double mix, Curve curve) {
    return setAnimation(track, resolve(anim), loop, mix, curve);
  }

  public TrackEntry setAnimation(int track, AnimationData anim, boolean loop, double mix) {
    return setAnimation(track, anim, loop, mix, defaultMixCurve);
  }

  /**
   * Play an animation on a track, fading from what it plays now over {@code mix} seconds with {@code curve} (null =
   * {@link #defaultMixCurve}). A fade that is still running keeps fading out underneath, so interrupting a fade
   * doesn't pop.
   */
  public TrackEntry setAnimation(int track, AnimationData anim, boolean loop, double mix, Curve curve) {
    TrackEntry entry = new TrackEntry(anim, loop);
    TrackEntry cur = get(track);
    endEntry(cur, mix);
    entry.mixCurve = curve != null ? curve : defaultMixCurve;
    if (cur != null && mix > 0) {
      entry.mixingFrom = cur;
      entry.mixDuration = mix;
      trimChain(entry);
    }
    put(track, entry);
    queue.removeIf(q -> q.track == track);
    for (Listener l : listeners) l.start(entry, track);
    return entry;
  }

  /** Queue an animation after the current one completes (non-looping) or after {@code delay} seconds. */
  public TrackEntry addAnimation(int track, String anim, boolean loop, double delay) {
    return addAnimation(track, resolve(anim), loop, delay, defaultMix);
  }

  public TrackEntry addAnimation(int track, AnimationData anim, boolean loop, double delay, double mix) {
    return addAnimation(track, anim, loop, delay, mix, defaultMixCurve);
  }

  /** {@link #addAnimation(int, AnimationData, boolean, double, double)} with the fade eased by {@code curve} (null = {@link #defaultMixCurve}). */
  public TrackEntry addAnimation(int track, AnimationData anim, boolean loop, double delay, double mix, Curve curve) {
    TrackEntry entry = new TrackEntry(anim, loop);
    entry.mixCurve = curve != null ? curve : defaultMixCurve;
    if (get(track) == null) {
      put(track, entry);
      for (Listener l : listeners) l.start(entry, track);
    } else queue.add(new Queued(track, entry, delay, mix));
    return entry;
  }

  public void clearTrack(int track) {
    endEntry(get(track), 0);
    if (track < tracks.size()) tracks.set(track, null);
  }

  /** Stop every track and every sound. */
  public void clearTracks() {
    tracks.clear();
    queue.clear();
    audio.stopAll(0);
  }

  public void update(double dt) {
    audio.update(dt);
    for (int track = 0; track < tracks.size(); track++) {
      TrackEntry e = tracks.get(track);
      if (e == null) continue;
      e.prevTime = e.time > 0 ? e.time : Math.min(e.prevTime, e.time);
      e.time += dt * e.speed;
      // Every fade in the chain keeps running; a finished fade lets go of everything under it.
      for (TrackEntry n = e; n != null && n.mixingFrom != null; n = n.mixingFrom) {
        TrackEntry from = n.mixingFrom;
        from.prevTime = from.time;
        from.time += dt * from.speed;
        n.mixTime += dt;
        if (n.mixTime >= n.mixDuration) n.mixingFrom = null;
      }
      if (dt > 0) {
        AudioDirector.playAudioKeys(audio, e.animation, e.prevTime, e.time, e.loop, e.uid);
        for (FiredEvent ev : Animations.eventsBetween(skeleton.doc, e.animation, e.prevTime, e.time, e.loop)) {
          if (ev.audio != null) {
            AudioDirector.PlayOptions o = new AudioDirector.PlayOptions();
            o.volume = ev.volume;
            o.owner = e.uid;
            o.source = "event:" + ev.name;
            audio.play(ev.audio, o);
          }
          for (Listener l : listeners) l.event(ev, track);
        }
      }
      double d = e.duration();
      if (d > 0) {
        double loops = Math.floor(e.time / d);
        if (e.loop ? loops > e.completedLoops : e.prevTime < d && e.time >= d) {
          e.completedLoops = loops;
          for (Listener l : listeners) l.complete(e, track);
          if (!e.loop) endEntry(e, 0);
        }
      }
      Queued q = null;
      for (Queued x : queue)
        if (x.track == track) {
          q = x;
          break;
        }
      if (q != null && (q.delay > 0 ? e.time >= q.delay : e.isComplete() || (e.loop && d > 0 && e.time >= d))) {
        queue.remove(q);
        endEntry(e, q.mix);
        q.entry.mixingFrom = e;
        q.entry.mixDuration = q.mix;
        trimChain(q.entry);
        tracks.set(track, q.entry);
        for (Listener l : listeners) l.start(q.entry, track);
      }
    }
  }

  // ---------------- Playback state (spec §13) ----------------

  /** A snapshot of the tracks, their fades and the queue (see {@link PlaybackState}). */
  public Map<String, Object> saveState() {
    List<Object> ts = new ArrayList<>();
    for (TrackEntry e : tracks) ts.add(e != null ? saveEntry(e) : null);
    List<Object> qs = new ArrayList<>();
    for (Queued q : queue) {
      Map<String, Object> o = new LinkedHashMap<>();
      o.put("track", q.track);
      o.put("entry", saveEntry(q.entry));
      o.put("delay", q.delay);
      o.put("mix", q.mix);
      qs.add(o);
    }
    Map<String, Object> o = new LinkedHashMap<>();
    o.put("defaultMix", defaultMix);
    o.put("defaultMixCurve", PlaybackState.curveJson(defaultMixCurve));
    o.put("tracks", ts);
    o.put("queue", qs);
    return o;
  }

  private static Map<String, Object> saveEntry(TrackEntry e) {
    Map<String, Object> o = new LinkedHashMap<>();
    o.put("animation", e.animation.id);
    o.put("loop", e.loop);
    o.put("time", e.time);
    o.put("prevTime", e.prevTime);
    o.put("speed", e.speed);
    o.put("alpha", e.alpha);
    o.put("mixTime", e.mixTime);
    o.put("mixDuration", e.mixDuration);
    o.put("mixCurve", PlaybackState.curveJson(e.mixCurve));
    o.put("completedLoops", e.completedLoops);
    if (e.additive) o.put("additive", true);
    o.put("mixingFrom", e.mixingFrom != null ? saveEntry(e.mixingFrom) : null);
    return o;
  }

  private TrackEntry restoreEntry(Map<String, Object> s) {
    String id = PlaybackState.str(s, "animation");
    TrackEntry e = new TrackEntry(resolve(id != null ? id : ""), PlaybackState.bool(s, "loop"));
    e.time = PlaybackState.num(s, "time", 0);
    e.prevTime = PlaybackState.num(s, "prevTime", 0);
    e.speed = PlaybackState.num(s, "speed", 1);
    e.alpha = PlaybackState.num(s, "alpha", 1);
    e.mixTime = PlaybackState.num(s, "mixTime", 0);
    e.mixDuration = PlaybackState.num(s, "mixDuration", 0);
    e.mixCurve = PlaybackState.curveFrom(s.get("mixCurve"));
    e.completedLoops = PlaybackState.num(s, "completedLoops", 0);
    e.additive = PlaybackState.bool(s, "additive");
    Object from = s.get("mixingFrom");
    if (from instanceof Map) e.mixingFrom = restoreEntry(PlaybackState.map(from));
    return e;
  }

  /** Put back a snapshot from {@link #saveState()}. Sounds already playing are left to the host; none are started. */
  public void restoreState(Map<String, Object> st) {
    List<TrackEntry> ts = new ArrayList<>();
    for (Object t : PlaybackState.list(st.get("tracks"))) ts.add(t instanceof Map ? restoreEntry(PlaybackState.map(t)) : null);
    List<Queued> qs = new ArrayList<>();
    for (Object x : PlaybackState.list(st.get("queue"))) {
      Map<String, Object> q = PlaybackState.map(x);
      qs.add(new Queued((int) PlaybackState.num(q, "track", 0), restoreEntry(PlaybackState.map(q.get("entry"))), PlaybackState.num(q, "delay", 0), PlaybackState.num(q, "mix", 0)));
    }
    defaultMix = PlaybackState.num(st, "defaultMix", 0.2);
    defaultMixCurve = PlaybackState.curveFrom(st.get("defaultMixCurve"));
    tracks.clear();
    tracks.addAll(ts);
    queue.clear();
    queue.addAll(qs);
  }

  public void apply() {
    apply(skeleton);
  }

  public void apply(Skeleton sk) {
    for (TrackEntry e : tracks) {
      if (e == null) continue;
      // The chain of fades, newest first; applied oldest first, each over the ones before it (see MixChain).
      List<TrackEntry> chain = new ArrayList<>();
      for (TrackEntry n = e; n != null; n = n.mixingFrom) chain.add(n);
      if (!e.additive) {
        play(sk, e, chain, 0, e.alpha);
        continue;
      }
      // Additive: the chain poses the bones from the setup pose and that change is added; the rest blends by alpha.
      java.util.Set<String> inherit = new java.util.HashSet<>();
      for (TrackEntry n : chain) inherit.addAll(Animations.inheritKeyed(n.animation, n.localTime()));
      Animations.applyAdditive(sk, e.alpha, () -> play(sk, e, chain, 1, 1), inherit);
      play(sk, e, chain, 2, e.alpha);
    }
  }

  /** Apply a track's chain of fades; part: 0 = every timeline, 1 = bone timelines only, 2 = the rest. */
  private static void play(Skeleton sk, TrackEntry e, List<TrackEntry> chain, int part, double alpha) {
    if (chain.size() == 1) {
      Animations.apply(sk, e.animation, part(e.animation, part), e.localTime(), alpha, (MixChain) null);
      return;
    }
    List<MixLink> links = new ArrayList<>(chain.size());
    for (TrackEntry n : chain) links.add(new MixLink(java.util.Collections.singletonList(n.animation), n.mixWeight()));
    for (int i = chain.size() - 1; i >= 0; i--) {
      TrackEntry n = chain.get(i);
      Animations.apply(sk, n.animation, part(n.animation, part), n.localTime(), alpha, new MixChain(links.subList(0, i), links.get(i).weight));
    }
  }

  private static List<com.openbone.runtime.data.Timeline> part(AnimationData a, int part) {
    return part == 0 ? a.timelines : Animations.splitBoneTimelines(a)[part - 1];
  }
}
