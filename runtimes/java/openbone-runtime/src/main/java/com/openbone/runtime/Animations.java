package com.openbone.runtime;

import com.openbone.runtime.data.AnimationData;
import com.openbone.runtime.data.EventData;
import com.openbone.runtime.data.Inherit;
import com.openbone.runtime.data.Key;
import com.openbone.runtime.data.OpenBoneDocument;
import com.openbone.runtime.data.ParticlesAttachment;
import com.openbone.runtime.data.Attachment;
import com.openbone.runtime.data.Timeline;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Objects;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Timeline sampling and application (runtime/animation.ts). */
public final class Animations {
  private Animations() {}

  /** Index of key a (and b = a + 1, or -1) and the eased fraction. */
  private static final class Located {
    Key a, b;
    double t;
    /** Index of a. */
    int i;
  }

  private static String attachmentName(Object v) {
    return v == null ? null : JsNum.str(v);
  }

  private static Located locate(Key[] keys, double time) {
    Located l = new Located();
    if (time <= keys[0].time) {
      l.a = keys[0];
      return l;
    }
    Key last = keys[keys.length - 1];
    if (time >= last.time) {
      l.a = last;
      l.i = keys.length - 1;
      return l;
    }
    int lo = 0, hi = keys.length - 1;
    while (hi - lo > 1) {
      int mid = (lo + hi) >> 1;
      if (keys[mid].time <= time) lo = mid;
      else hi = mid;
    }
    l.a = keys[lo];
    l.b = keys[hi];
    l.i = lo;
    double span = l.b.time - l.a.time;
    double f = (time - l.a.time) / (span == 0 || Double.isNaN(span) ? 1 : span);
    l.t = l.a.curve.apply(f);
    return l;
  }

  static double num(Object v) {
    return JsNum.toNumber(v);
  }

  public static double sampleNumber(Key[] keys, double time) {
    Located l = locate(keys, time);
    if (l.b == null || l.a.curve.isStepped()) return num(l.a.value);
    return MathUtil.lerp(num(l.a.value), num(l.b.value), l.t);
  }

  public static double[] sampleArray(Key[] keys, double time) {
    Located l = locate(keys, time);
    double[] av = l.a.value instanceof double[] ? (double[]) l.a.value : new double[0];
    if (l.b == null || l.a.curve.isStepped()) return av;
    double[] bv = l.b.value instanceof double[] ? (double[]) l.b.value : new double[0];
    int n = Math.max(av.length, bv.length);
    double[] out = new double[n];
    for (int i = 0; i < n; i++) out[i] = MathUtil.lerp(i < av.length ? av[i] : 0, i < bv.length ? bv[i] : 0, l.t);
    return out;
  }

  public static Object sampleStep(Key[] keys, double time) {
    return locate(keys, time).a.value;
  }

  /** Local playback time for a total elapsed time. */
  public static double localTime(AnimationData anim, double total, boolean loop) {
    double d = anim.duration();
    if (d <= 0) return 0;
    if (loop) return ((total % d) + d) % d;
    return Math.min(Math.max(total, 0), d);
  }

  /** Pose the skeleton with an animation at local time {@code time}, mixed over the current pose by {@code alpha}. */
  public static void apply(Skeleton sk, AnimationData anim, double time, double alpha) {
    apply(sk, anim, anim.timelines, time, alpha, (MixChain) null);
  }

  /** The same, for an animation being faded out (see {@link MixOut}); {@code mixOut} may be null. */
  public static void apply(Skeleton sk, AnimationData anim, double time, double alpha, MixOut mixOut) {
    apply(sk, anim, anim.timelines, time, alpha, toChain(mixOut));
  }

  /** The same, for a member of a chain of cross-fades (see {@link MixChain}); {@code chain} may be null. */
  public static void apply(Skeleton sk, AnimationData anim, double time, double alpha, MixChain chain) {
    apply(sk, anim, anim.timelines, time, alpha, chain);
  }

  private static MixChain toChain(MixOut m) {
    return m == null ? null : new MixChain(java.util.Collections.singletonList(new MixLink(m.into, 1 - m.alpha)), 1);
  }

  private static final java.util.Map<AnimationData, List<Timeline>[]> BONE_PARTS =
      java.util.Collections.synchronizedMap(new java.util.WeakHashMap<>());

  /** An animation's timelines split into its bone timelines ([0]) and the rest ([1]), cached per animation. */
  @SuppressWarnings("unchecked")
  public static List<Timeline>[] splitBoneTimelines(AnimationData anim) {
    return BONE_PARTS.computeIfAbsent(anim, a -> {
      List<Timeline> bones = new ArrayList<>(), rest = new ArrayList<>();
      for (Timeline tl : a.timelines) (tl.target.equals("bone") ? bones : rest).add(tl);
      return new List[] {bones, rest};
    });
  }

  private static final String[] ADD_PROPS = {"x", "y", "rotation", "scaleX", "scaleY", "shearX", "shearY"};

  /**
   * Add a pose on top of the current one: {@code poseBones} poses the bones from the setup pose, and each bone's change
   * from the setup pose (x, y, rotation the short way, scale, shear) times {@code mix} is added to the pose that was there
   * before. Inherit modes aren't added: a bone keeps the mode underneath unless {@code keysInherit} has it and {@code mix}
   * is at least 0.5. Used by additive animation tracks and additive sliders.
   */
  public static void applyAdditive(Skeleton sk, double mix, Runnable poseBones, Set<String> keysInherit) {
    if (mix <= 0) return;
    List<Bone> bones = sk.bones;
    double[][] before = new double[bones.size()][ADD_PROPS.length];
    Inherit[] inherits = new Inherit[bones.size()];
    for (int i = 0; i < bones.size(); i++) {
      for (int k = 0; k < ADD_PROPS.length; k++) before[i][k] = bones.get(i).get(ADD_PROPS[k]);
      inherits[i] = bones.get(i).inherit;
    }
    for (Bone b : bones) b.setToSetupPose();
    poseBones.run();
    for (int i = 0; i < bones.size(); i++) {
      Bone b = bones.get(i);
      for (int k = 0; k < ADD_PROPS.length; k++) {
        String p = ADD_PROPS[k];
        double d = b.get(p) - b.data.get(p);
        b.set(p, before[i][k] + (p.equals("rotation") ? MathUtil.wrapDeg(d) : d) * mix);
      }
      if (mix < 0.5 || keysInherit == null || !keysInherit.contains(b.data.id)) b.inherit = inherits[i];
    }
  }

  /** Whether a delayed timeline hasn't reached its first key at {@code time} (it does nothing until then). */
  private static boolean waiting(Timeline tl, double time) {
    return tl.delayed && tl.keys.length > 0 && time < tl.keys[0].time;
  }

  /** Ids of the bones an animation keys the inherit mode of at {@code time} (a delayed timeline counts from its first key). */
  public static Set<String> inheritKeyed(AnimationData anim, double time) {
    Set<String> ids = new HashSet<>();
    for (Timeline tl : anim.timelines) if (tl.target.equals("bone") && tl.property.equals("inherit") && !waiting(tl, time)) ids.add(tl.id);
    return ids;
  }

  /** The lerp weight a chain member applies a blending timeline with (see {@link MixChain}). */
  public static double chainAlpha(MixChain chain, Timeline tl) {
    double remaining = 1;
    double claimed = 0;
    for (MixLink link : chain.newer) {
      if (keyedBy(link.animations, tl)) claimed += remaining * link.weight;
      remaining *= 1 - link.weight;
    }
    double share = remaining * chain.weight;
    double free = 1 - claimed;
    return free > 1e-9 ? Math.min(1, share / free) : 0;
  }

  /** True for timelines whose values blend (a mix fades them); false for the ones that switch at keys. */
  static boolean blends(Timeline tl) {
    switch (tl.target) {
      case "bone": return !"inherit".equals(tl.property);
      case "slot": return "color".equals(tl.property) || "dark".equals(tl.property);
      case "ik": return !"bend".equals(tl.property) && !"stretch".equals(tl.property) && !"compress".equals(tl.property);
      case "transform":
      case "path":
      case "physics":
      case "deform": return true;
      case "particles": return "rate".equals(tl.property);
      default: return false;
    }
  }

  /**
   * Whether any of {@code anims} has a keyed timeline for the same value as {@code tl} (same target, id, property and
   * attachment). Delayed timelines don't count: they may not have started, so the value under them has to fade by itself.
   */
  public static boolean keyedBy(List<AnimationData> anims, Timeline tl) {
    for (AnimationData a : anims)
      for (Timeline o : a.timelines)
        if (o.keys.length > 0 && !o.delayed && Objects.equals(o.target, tl.target) && Objects.equals(o.id, tl.id)
            && Objects.equals(o.property, tl.property) && Objects.equals(o.attachment, tl.attachment)) return true;
    return false;
  }

  static void apply(Skeleton sk, AnimationData anim, List<Timeline> timelines, double time, double alpha) {
    apply(sk, anim, timelines, time, alpha, (MixChain) null);
  }

  static void apply(Skeleton sk, AnimationData anim, List<Timeline> timelines, double time, double full, MixChain chain) {
    if (full <= 0) return;
    // Switches (attachments, inherit modes, IK steps) follow the fade's own weight: they change at its halfway point.
    double own = chain != null ? full * chain.weight : full;
    // Sequences follow the dominant animation's time.
    if (own >= 0.5 || sk.animationTime == null) sk.animationTime = time;
    // Draw order folders apply after the skeleton-wide draw order, which would otherwise replace them.
    List<Object[]> folders = null;
    for (Timeline tl : timelines) {
      if (tl.keys.length == 0 || waiting(tl, time)) continue;
      double alpha = chain != null && blends(tl) ? full * chainAlpha(chain, tl) : own;
      if (alpha <= 0) continue;
      switch (tl.target) {
        case "bone": {
          Bone bone = sk.boneById(tl.id);
          if (bone == null) break;
          if (tl.property.equals("inherit")) {
            if (alpha >= 0.5) bone.inherit = Inherit.parse(JsNum.str(sampleStep(tl.keys, time)));
            break;
          }
          double v = sampleNumber(tl.keys, time);
          String prop = tl.property;
          double cur = bone.get(prop);
          bone.set(prop, alpha >= 1 ? v : prop.equals("rotation") ? MathUtil.lerpAngle(cur, v, alpha) : MathUtil.lerp(cur, v, alpha));
          break;
        }
        case "slot": {
          Slot slot = sk.slotById(tl.id);
          if (slot == null) break;
          if (tl.property.equals("color") || tl.property.equals("dark")) {
            Located l = locate(tl.keys, time);
            double[] ca = MathUtil.parseHex((String) l.a.value);
            double[] v = l.b == null || l.a.curve.isStepped() ? ca : MathUtil.lerpColor(ca, MathUtil.parseHex((String) l.b.value), l.t);
            if (tl.property.equals("color")) slot.color = alpha >= 1 ? v : MathUtil.lerpColor(slot.color, v, alpha);
            else slot.dark = alpha >= 1 ? v : MathUtil.lerpColor(slot.dark != null ? slot.dark : new double[] {0, 0, 0, 1}, v, alpha);
          } else if (alpha >= 0.5) {
            // A key with `fade` fades from the attachment before it (the previous key's, or what the slot showed for
            // the first key) over `fade` seconds from the key's time. Before a first key with a fade, the slot keeps
            // what it shows.
            Located l = locate(tl.keys, time);
            Key a = l.a;
            if (l.i == 0 && time < a.time && a.fade > 0) break;
            String from = l.i > 0 ? attachmentName(tl.keys[l.i - 1].value) : slot.attachmentName;
            slot.attachmentName = attachmentName(a.value);
            if (a.fade > 0 && time >= a.time && time < a.time + a.fade && !Objects.equals(from, slot.attachmentName)) {
              slot.fadeFrom = from;
              slot.fadeProgress = (time - a.time) / a.fade;
            } else {
              slot.fadeFrom = null;
              slot.fadeProgress = 1;
            }
          }
          break;
        }
        case "ik":
        case "transform":
        case "path":
        case "physics": {
          Skeleton.ConstraintValues values = sk.constraintValues.get(tl.id);
          if (values == null) break;
          String prop = tl.property;
          if (tl.target.equals("ik") && (prop.equals("bend") || prop.equals("stretch") || prop.equals("compress"))) {
            if (alpha >= 0.5) values.put(prop, num(sampleStep(tl.keys, time)));
          } else values.put(prop, MathUtil.lerp(values.get(prop, 0), sampleNumber(tl.keys, time), alpha));
          break;
        }
        case "particles": {
          Slot slot = sk.slotById(tl.id);
          if (slot == null) break;
          ParticleEmitter.Values cur = sk.particleValues.get(tl.id);
          if (cur == null) cur = new ParticleEmitter.Values();
          if (tl.property.equals("emitting")) {
            if (alpha >= 0.5) {
              Object v = sampleStep(tl.keys, time);
              cur.emitting = v == null ? null : JsNum.truthy(v);
            }
          } else {
            Attachment att = sk.getAttachment(slot);
            double base = cur.rate != null ? cur.rate : att instanceof ParticlesAttachment ? ((ParticlesAttachment) att).rate : 0;
            cur.rate = MathUtil.lerp(base, sampleNumber(tl.keys, time), alpha);
          }
          sk.particleValues.put(tl.id, cur);
          break;
        }
        case "deform": {
          Slot slot = sk.slotById(tl.id);
          if (slot == null) break;
          double[] v = sampleArray(tl.keys, time);
          Map<String, double[]> into = tl.influences ? slot.deformInfluences : slot.deform;
          Map<String, double[]> other = tl.influences ? slot.deform : slot.deformInfluences;
          double[] cur = into.get(tl.attachment);
          double[] out;
          if (cur != null && alpha < 1) {
            out = new double[v.length];
            for (int i = 0; i < v.length; i++) out[i] = MathUtil.lerp(i < cur.length ? cur[i] : 0, v[i], alpha);
          } else if (alpha < 1) {
            out = new double[v.length];
            for (int i = 0; i < v.length; i++) out[i] = v[i] * alpha;
          } else out = v;
          into.put(tl.attachment, out);
          // Offsets of the other layout are replaced too: they ease out by what this timeline takes.
          double[] rest = other.get(tl.attachment);
          if (rest != null) {
            if (alpha >= 1) other.remove(tl.attachment);
            else {
              double[] eased = new double[rest.length];
              for (int i = 0; i < rest.length; i++) eased[i] = rest[i] * (1 - alpha);
              other.put(tl.attachment, eased);
            }
          }
          break;
        }
        case "sequence": {
          Slot slot = sk.slotById(tl.id);
          if (slot == null) break;
          if (alpha >= 0.5) slot.sequenceFrames.put(tl.attachment, sampleNumber(tl.keys, time));
          break;
        }
        case "skin": {
          // Switches like attachments: the stronger side of a mix wins.
          if (alpha >= 0.5) {
            Object v = sampleStep(tl.keys, time);
            sk.applySkinKey(v instanceof String ? (String) v : null);
          }
          break;
        }
        case "drawOrder": {
          if (alpha < 0.5) break;
          Object ov = sampleStep(tl.keys, time);
          String[] order = ov instanceof String[] ? (String[]) ov : new String[0];
          if (tl.slots != null) {
            if (folders == null) folders = new ArrayList<>();
            folders.add(new Object[] {tl.slots, order});
            break;
          }
          List<Slot> listed = new ArrayList<>();
          for (String id : order) {
            Slot s = id == null ? null : sk.slotById(id);
            if (s != null) listed.add(s);
          }
          Set<Slot> placed = new HashSet<>(listed);
          Slot[] out = new Slot[sk.slots.size()];
          for (int i = 0; i < out.length; i++) if (!placed.contains(sk.slots.get(i))) out[i] = sk.slots.get(i);
          int next = 0;
          for (int i = 0; i < out.length && next < listed.size(); i++) if (out[i] == null) out[i] = listed.get(next++);
          List<Slot> order2 = new ArrayList<>();
          for (Slot s : out) if (s != null) order2.add(s);
          sk.drawOrder = order2;
          break;
        }
        default:
          break;
      }
    }
    if (folders != null) for (Object[] f : folders) applyFolderOrder(sk, (String[]) f[0], (String[]) f[1]);
  }

  /**
   * A draw order folder key: the folder's slots keep the places they hold in the draw order now, and are reordered
   * among those places by the skeleton-wide rule (unlisted slots keep their setup place within the folder, the listed
   * ones fill the rest in the key's order).
   */
  public static void applyFolderOrder(Skeleton sk, String[] slots, String[] order) {
    Set<String> inFolder = new HashSet<>(java.util.Arrays.asList(slots));
    List<Integer> places = new ArrayList<>();
    for (int i = 0; i < sk.drawOrder.size(); i++) if (inFolder.contains(sk.drawOrder.get(i).data.id)) places.add(i);
    if (places.size() < 2) return;
    // The folder's slots in setup (document) order.
    java.util.Map<Slot, Integer> setup = new java.util.HashMap<>();
    for (int i = 0; i < sk.slots.size(); i++) setup.put(sk.slots.get(i), i);
    List<Slot> members = new ArrayList<>();
    for (int p : places) members.add(sk.drawOrder.get(p));
    members.sort((a, b) -> Integer.compare(setup.get(a), setup.get(b)));
    List<Slot> listed = new ArrayList<>();
    for (String id : order) {
      Slot slot = id == null ? null : sk.slotById(id);
      if (slot != null && inFolder.contains(id) && !listed.contains(slot)) listed.add(slot);
    }
    Set<Slot> placed = new HashSet<>(listed);
    Slot[] out = new Slot[members.size()];
    for (int i = 0; i < out.length; i++) if (!placed.contains(members.get(i))) out[i] = members.get(i);
    int next = 0;
    for (int i = 0; i < out.length && next < listed.size(); i++) if (out[i] == null) out[i] = listed.get(next++);
    List<Slot> drawOrder = new ArrayList<>(sk.drawOrder);
    for (int i = 0; i < places.size(); i++) drawOrder.set(places.get(i), out[i]);
    sk.drawOrder = drawOrder;
  }

  /** Event keys crossed when total time moves from prev (exclusive) to next (inclusive). */
  public static List<FiredEvent> eventsBetween(OpenBoneDocument doc, AnimationData anim, double prev, double next, boolean loop) {
    List<FiredEvent> out = new ArrayList<>();
    if (anim.events.isEmpty() || next <= prev) return out;
    double d = anim.duration();
    for (AnimationData.EventKey k : anim.events) {
      EventData ev = doc.eventById(k.event);
      if (ev == null) continue;
      if (!loop || d <= 0) {
        if (k.time > prev && k.time <= next) out.add(fire(k, ev, anim));
        continue;
      }
      double first = Math.floor(prev / d), lastC = Math.floor(next / d);
      for (double c = first; c <= lastC; c++) {
        double at = c * d + k.time;
        if (at > prev && at <= next) out.add(fire(k, ev, anim));
      }
    }
    return out;
  }

  private static FiredEvent fire(AnimationData.EventKey k, EventData ev, AnimationData anim) {
    return new FiredEvent(ev.name, ev.id, k.time, k.intValue != null ? k.intValue : ev.intValue, k.floatValue != null ? k.floatValue : ev.floatValue,
        k.stringValue != null ? k.stringValue : ev.stringValue, ev.audio != null && !ev.audio.isEmpty() ? ev.audio : null, ev.volume, anim.name);
  }
}
