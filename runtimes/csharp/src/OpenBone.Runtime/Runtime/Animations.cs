using System;
using System.Collections.Generic;
using OpenBone.Json;

namespace OpenBone
{
    /// <summary>An event fired by an animation key, a listener or a script.</summary>
    public sealed class FiredEvent : IJsonWritable
    {
        public string Name, Id;
        public double Time, Int, Float;
        public string String;
        /// <summary>Sound (or audio asset) the event plays, and its volume multiplier.</summary>
        public string Audio;
        public double? Volume;
        public string Animation;

        public JsonValue ToJson()
        {
            var o = JsonValue.NewObject();
            o.Set("name", JsonValue.String(Name));
            o.Set("id", JsonValue.String(Id));
            o.Set("time", JsonValue.Number(Time));
            o.Set("int", JsonValue.Number(Int));
            o.Set("float", JsonValue.Number(Float));
            o.Set("string", JsonValue.String(String));
            if (!string.IsNullOrEmpty(Audio)) o.Set("audio", JsonValue.String(Audio));
            if (Volume.HasValue) o.Set("volume", JsonValue.Number(Volume.Value));
            o.Set("animation", JsonValue.String(Animation));
            return o;
        }
    }

    /// <summary>
    /// How an animation being faded out is applied during a cross-fade: its blending timelines that none of <see cref="Into"/>
    /// key use <see cref="Alpha"/> (the outgoing weight, 1 - mix) instead of the full weight, so they ease back to the pose
    /// underneath (the setup pose on the first track / layer) instead of holding and snapping when the fade ends.
    /// </summary>
    public sealed class MixOut
    {
        public IReadOnlyList<AnimationData> Into;
        public double Alpha;
    }

    /// <summary>One cross-fade that is fading in over an older pose: what it plays and its (eased) weight, 0..1.</summary>
    public sealed class MixLink
    {
        public IReadOnlyList<AnimationData> Animations;
        public double Weight;
    }

    /// <summary>
    /// Where an animation sits in a chain of cross-fades (a fade interrupted by another fade keeps fading out instead of
    /// popping). <see cref="Newer"/>: the fades started after this one, newest first. <see cref="Weight"/>: this one's own
    /// eased fade-in weight (1 when it isn't fading in).
    /// </summary>
    /// <remarks>
    /// Every blending value ends up a weighted mix of the chain and the pose underneath. Going from the newest fade to the
    /// oldest, a fade that keys the value takes <c>remaining * weight</c> of it, and every fade (keying it or not) leaves
    /// <c>remaining * (1 - weight)</c> for the older ones, so values a newer fade doesn't key ease towards the pose
    /// underneath. Applied oldest first, each animation lerps by its share over what is left. With one fade this is
    /// <see cref="MixOut"/>.
    /// </remarks>
    public sealed class MixChain
    {
        public IReadOnlyList<MixLink> Newer = Array.Empty<MixLink>();
        public double Weight = 1;
    }

    /// <summary>runtime/animation.ts: timeline sampling and application.</summary>
    public static class Animations
    {
        struct Located
        {
            public Key A, B;
            public double T;
            /// <summary>Index of A.</summary>
            public int I;
        }

        static Located Locate(List<Key> keys, double time)
        {
            if (time <= keys[0].Time) return new Located { A = keys[0] };
            var last = keys[keys.Count - 1];
            if (time >= last.Time) return new Located { A = last, I = keys.Count - 1 };
            int lo = 0, hi = keys.Count - 1;
            while (hi - lo > 1)
            {
                int mid = (lo + hi) >> 1;
                if (keys[mid].Time <= time) lo = mid; else hi = mid;
            }
            var a = keys[lo];
            var b = keys[hi];
            double span = b.Time - a.Time;
            if (span == 0 || double.IsNaN(span)) span = 1;
            double f = (time - a.Time) / span;
            return new Located { A = a, B = b, T = MathUtil.EvalCurve(a.Curve, f), I = lo };
        }

        static double Num(object v) => v is double d ? d : Js.ToNumber(v);

        public static double SampleNumber(List<Key> keys, double time)
        {
            var l = Locate(keys, time);
            if (l.B == null || l.A.Curve.Kind == CurveKind.Stepped) return Num(l.A.Value);
            return MathUtil.Lerp(Num(l.A.Value), Num(l.B.Value), l.T);
        }

        public static double[] SampleArray(List<Key> keys, double time)
        {
            var l = Locate(keys, time);
            var av = l.A.Value as double[] ?? new double[0];
            if (l.B == null || l.A.Curve.Kind == CurveKind.Stepped) return av;
            var bv = l.B.Value as double[] ?? new double[0];
            int n = Math.Max(av.Length, bv.Length);
            var o = new double[n];
            for (int i = 0; i < n; i++) o[i] = MathUtil.Lerp(i < av.Length ? av[i] : 0, i < bv.Length ? bv[i] : 0, l.T);
            return o;
        }

        public static object SampleStep(List<Key> keys, double time) => Locate(keys, time).A.Value;

        /// <summary>Local playback time for a total elapsed time.</summary>
        public static double LocalTime(AnimationData anim, double total, bool loop)
        {
            double d = anim.ComputedDuration();
            if (d <= 0) return 0;
            if (loop) return ((total % d) + d) % d;
            return Math.Min(Math.Max(total, 0), d);
        }

        public static void Apply(Skeleton sk, AnimationData anim, double time, double alpha = 1, MixOut mixOut = null) => Apply(sk, anim, anim.Timelines, time, alpha, mixOut);

        /// <summary>Pose a member of a chain of cross-fades (see <see cref="MixChain"/>).</summary>
        public static void Apply(Skeleton sk, AnimationData anim, double time, double alpha, MixChain chain) => Apply(sk, anim, anim.Timelines, time, alpha, chain);

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<AnimationData, Tuple<List<Timeline>, List<Timeline>>> _boneParts =
            new System.Runtime.CompilerServices.ConditionalWeakTable<AnimationData, Tuple<List<Timeline>, List<Timeline>>>();

        /// <summary>An animation's timelines split into its bone timelines and the rest (cached per animation).</summary>
        public static (List<Timeline> Bones, List<Timeline> Others) SplitBoneTimelines(AnimationData anim)
        {
            var p = _boneParts.GetValue(anim, a => Tuple.Create(a.Timelines.FindAll(tl => tl.Target == "bone"), a.Timelines.FindAll(tl => tl.Target != "bone")));
            return (p.Item1, p.Item2);
        }

        static readonly string[] AddProps = { "x", "y", "rotation", "scaleX", "scaleY", "shearX", "shearY" };

        /// <summary>
        /// Add a pose on top of the current one: <paramref name="poseBones"/> poses the bones from the setup pose, and each
        /// bone's change from the setup pose (x, y, rotation the short way, scale, shear) times <paramref name="mix"/> is added
        /// to the pose that was there before. Inherit modes aren't added: a bone keeps the mode underneath unless
        /// <paramref name="keysInherit"/> has it and <paramref name="mix"/> is at least 0.5. Used by additive animation
        /// tracks and additive sliders.
        /// </summary>
        public static void ApplyAdditive(Skeleton sk, double mix, Action poseBones, ICollection<string> keysInherit = null)
        {
            if (mix <= 0) return;
            var bones = sk.Bones;
            var before = new double[bones.Count][];
            var inherits = new string[bones.Count];
            for (int i = 0; i < bones.Count; i++)
            {
                var b = bones[i];
                before[i] = new[] { b.X, b.Y, b.Rotation, b.ScaleX, b.ScaleY, b.ShearX, b.ShearY };
                inherits[i] = b.Inherit;
            }
            foreach (var b in bones) b.SetToSetupPose();
            poseBones();
            for (int i = 0; i < bones.Count; i++)
            {
                var b = bones[i];
                for (int k = 0; k < AddProps.Length; k++)
                {
                    string p = AddProps[k];
                    double d = b.Get(p).Value - Bone.DataProp(b.Data, p);
                    b.Set(p, before[i][k] + (p == "rotation" ? MathUtil.WrapDeg(d) : d) * mix);
                }
                if (mix < 0.5 || keysInherit == null || !keysInherit.Contains(b.Data.Id)) b.Inherit = inherits[i];
            }
        }

        /// <summary>Whether a timeline does nothing yet at <paramref name="time"/>: delayed, and before its first key.</summary>
        static bool Waiting(Timeline tl, double time) => tl.Delayed && tl.Keys.Count > 0 && time < tl.Keys[0].Time;

        /// <summary>Ids of the bones an animation keys the inherit mode of at <paramref name="time"/> (a delayed timeline counts from its first key).</summary>
        public static HashSet<string> InheritKeyed(AnimationData anim, double time)
        {
            var ids = new HashSet<string>();
            foreach (var tl in anim.Timelines) if (tl.Target == "bone" && tl.Property == "inherit" && tl.Id != null && !Waiting(tl, time)) ids.Add(tl.Id);
            return ids;
        }

        /// <summary>The lerp weight a chain member applies a blending timeline with (see <see cref="MixChain"/>).</summary>
        public static double ChainAlpha(MixChain chain, Timeline tl)
        {
            double remaining = 1;
            double claimed = 0;
            foreach (var link in chain.Newer)
            {
                if (KeyedBy(link.Animations, tl)) claimed += remaining * link.Weight;
                remaining *= 1 - link.Weight;
            }
            double share = remaining * chain.Weight;
            double free = 1 - claimed;
            return free > 1e-9 ? Math.Min(1, share / free) : 0;
        }

        /// <summary>True for timelines whose values blend (a mix fades them); false for the ones that switch at keys.</summary>
        static bool Blends(Timeline tl)
        {
            switch (tl.Target)
            {
                case "bone": return tl.Property != "inherit";
                case "slot": return tl.Property == "color" || tl.Property == "dark";
                case "ik": return tl.Property != "bend" && tl.Property != "stretch" && tl.Property != "compress";
                case "transform":
                case "path":
                case "physics":
                case "deform": return true;
                case "particles": return tl.Property == "rate";
                default: return false;
            }
        }

        /// <summary>
        /// Whether any of <paramref name="anims"/> has a keyed timeline for the same value as <paramref name="tl"/> (same target,
        /// id, property and attachment). Delayed timelines don't count: they may not have started, so the value under them has
        /// to fade by itself.
        /// </summary>
        public static bool KeyedBy(IReadOnlyList<AnimationData> anims, Timeline tl)
        {
            foreach (var a in anims)
                foreach (var o in a.Timelines)
                    if (o.Keys.Count > 0 && !o.Delayed && o.Target == tl.Target && o.Id == tl.Id && o.Property == tl.Property && o.Attachment == tl.Attachment) return true;
            return false;
        }

        /// <summary>Pose the skeleton with an animation's timelines at local time, blended over the current pose by alpha (§5).
        /// With <paramref name="mixOut"/> (an animation being faded out), blending timelines none of its <c>Into</c> key use its alpha (§5.1a).</summary>
        public static void Apply(Skeleton sk, AnimationData anim, List<Timeline> timelines, double time, double full, MixOut mixOut = null) =>
            Apply(sk, anim, timelines, time, full, mixOut == null ? null : new MixChain { Newer = new[] { new MixLink { Animations = mixOut.Into, Weight = 1 - mixOut.Alpha } }, Weight = 1 });

        /// <summary>The same, for a member of a chain of cross-fades (see <see cref="MixChain"/>).</summary>
        public static void Apply(Skeleton sk, AnimationData anim, List<Timeline> timelines, double time, double full, MixChain chain)
        {
            if (full <= 0) return;
            // Switches (attachments, inherit modes, IK steps) follow the fade's own weight: they change at its halfway point.
            double own = chain != null ? full * chain.Weight : full;
            // Sequences follow the dominant animation's time.
            if (own >= 0.5 || sk.AnimationTime == null) sk.AnimationTime = time;
            // Draw order folders apply after the skeleton-wide draw order, which would otherwise replace them.
            List<(List<string> Slots, string[] Order)> folders = null;
            foreach (var tl in timelines)
            {
                if (tl.Keys.Count == 0 || Waiting(tl, time)) continue;
                double alpha = chain != null && Blends(tl) ? full * ChainAlpha(chain, tl) : own;
                if (alpha <= 0) continue;
                switch (tl.Target)
                {
                    case "bone":
                        {
                            var bone = sk.BoneById(tl.Id);
                            if (bone == null) break;
                            if (tl.Property == "inherit")
                            {
                                if (alpha >= 0.5) bone.Inherit = SampleStep(tl.Keys, time) as string;
                                break;
                            }
                            double v = SampleNumber(tl.Keys, time);
                            var cur = bone.Get(tl.Property);
                            if (cur == null) break;
                            bone.Set(tl.Property, alpha >= 1 ? v : tl.Property == "rotation" ? MathUtil.LerpAngle(cur.Value, v, alpha) : MathUtil.Lerp(cur.Value, v, alpha));
                            break;
                        }
                    case "slot":
                        {
                            var slot = sk.SlotById(tl.Id);
                            if (slot == null) break;
                            if (tl.Property == "color" || tl.Property == "dark")
                            {
                                var l = Locate(tl.Keys, time);
                                var ca = MathUtil.ParseHex(l.A.Value as string);
                                var v = l.B == null || l.A.Curve.Kind == CurveKind.Stepped ? ca : MathUtil.LerpColor(ca, MathUtil.ParseHex(l.B.Value as string), l.T);
                                if (tl.Property == "color") slot.Color = alpha >= 1 ? v : MathUtil.LerpColor(slot.Color, v, alpha);
                                else slot.Dark = alpha >= 1 ? v : MathUtil.LerpColor(slot.Dark ?? new double[] { 0, 0, 0, 1 }, v, alpha);
                            }
                            else if (alpha >= 0.5)
                            {
                                // A key with `fade` fades from the attachment before it (the previous key's, or what the slot
                                // showed for the first key) over `fade` seconds from the key's time. Before a first key with a
                                // fade, the slot keeps what it shows.
                                var l = Locate(tl.Keys, time);
                                var a = l.A;
                                if (l.I == 0 && time < a.Time && a.Fade > 0) break;
                                var from = l.I > 0 ? tl.Keys[l.I - 1].Value as string : slot.AttachmentName;
                                slot.AttachmentName = a.Value as string;
                                if (a.Fade > 0 && time >= a.Time && time < a.Time + a.Fade && from != slot.AttachmentName)
                                {
                                    slot.FadeFrom = from;
                                    slot.FadeProgress = (time - a.Time) / a.Fade;
                                }
                                else
                                {
                                    slot.FadeFrom = null;
                                    slot.FadeProgress = 1;
                                }
                            }
                            break;
                        }
                    case "ik":
                    case "transform":
                    case "path":
                    case "physics":
                        {
                            if (tl.Id == null || !sk.ConstraintValues.TryGetValue(tl.Id, out var values)) break;
                            var prop = tl.Property ?? "undefined";
                            if (tl.Target == "ik" && (prop == "bend" || prop == "stretch" || prop == "compress"))
                            {
                                if (alpha >= 0.5) values[prop] = Num(SampleStep(tl.Keys, time));
                            }
                            else values[prop] = MathUtil.Lerp(values.TryGetValue(prop, out var c0) ? c0 : 0, SampleNumber(tl.Keys, time), alpha);
                            break;
                        }
                    case "particles":
                        {
                            var slot = sk.SlotById(tl.Id);
                            if (slot == null) break;
                            sk.ParticleValues.TryGetValue(tl.Id, out var cur);
                            cur = cur ?? new EmitterValues();
                            if (tl.Property == "emitting")
                            {
                                if (alpha >= 0.5) cur.Emitting = Js.Truthy(SampleStep(tl.Keys, time));
                            }
                            else
                            {
                                var att = sk.GetAttachment(slot);
                                double baseRate = cur.Rate ?? (att is ParticlesAttachment pa ? pa.Rate : 0);
                                cur.Rate = MathUtil.Lerp(baseRate, SampleNumber(tl.Keys, time), alpha);
                            }
                            sk.ParticleValues[tl.Id] = cur;
                            break;
                        }
                    case "deform":
                        {
                            var slot = sk.SlotById(tl.Id);
                            if (slot == null) break;
                            var v = SampleArray(tl.Keys, time);
                            var name = tl.Attachment ?? "undefined";
                            var into = tl.PerInfluence ? slot.DeformInfluences : slot.Deform;
                            var other = tl.PerInfluence ? slot.Deform : slot.DeformInfluences;
                            into.TryGetValue(name, out var cur);
                            double[] o;
                            if (cur != null && alpha < 1)
                            {
                                o = new double[v.Length];
                                for (int i = 0; i < v.Length; i++) o[i] = MathUtil.Lerp(i < cur.Length ? cur[i] : 0, v[i], alpha);
                            }
                            else if (alpha < 1)
                            {
                                o = new double[v.Length];
                                for (int i = 0; i < v.Length; i++) o[i] = v[i] * alpha;
                            }
                            else o = v;
                            into[name] = o;
                            // Offsets of the other layout are replaced too: they ease out by what this timeline takes.
                            if (other.TryGetValue(name, out var rest))
                            {
                                if (alpha >= 1) other.Remove(name);
                                else
                                {
                                    var eased = new double[rest.Length];
                                    for (int i = 0; i < rest.Length; i++) eased[i] = rest[i] * (1 - alpha);
                                    other[name] = eased;
                                }
                            }
                            break;
                        }
                    case "sequence":
                        {
                            var slot = sk.SlotById(tl.Id);
                            if (slot == null) break;
                            if (alpha >= 0.5) slot.SequenceFrames[tl.Attachment ?? "undefined"] = SampleNumber(tl.Keys, time);
                            break;
                        }
                    case "skin":
                        // Switches like attachments: the stronger side of a mix wins.
                        if (alpha >= 0.5) sk.ApplySkinKey(SampleStep(tl.Keys, time) as string);
                        break;
                    case "drawOrder":
                        {
                            if (alpha < 0.5) break;
                            var order = SampleStep(tl.Keys, time) as string[] ?? new string[0];
                            if (tl.Slots != null)
                            {
                                (folders ??= new List<(List<string>, string[])>()).Add((tl.Slots, order));
                                break;
                            }
                            // Like Spine: slots the key doesn't list keep their setup places; the listed ones fill the
                            // other places, back to front in the key's order.
                            var listed = new List<Slot>();
                            foreach (var id in order) { var s = sk.SlotById(id); if (s != null) listed.Add(s); }
                            var placed = new HashSet<Slot>(listed);
                            var outArr = new Slot[sk.Slots.Count];
                            for (int i = 0; i < sk.Slots.Count; i++) if (!placed.Contains(sk.Slots[i])) outArr[i] = sk.Slots[i];
                            int next = 0;
                            for (int i = 0; i < outArr.Length && next < listed.Count; i++) if (outArr[i] == null) outArr[i] = listed[next++];
                            var dro = new List<Slot>();
                            foreach (var s in outArr) if (s != null) dro.Add(s);
                            sk.DrawOrder = dro;
                            break;
                        }
                }
            }
            if (folders != null) foreach (var f in folders) ApplyFolderOrder(sk, f.Slots, f.Order);
        }

        /// <summary>
        /// A draw order folder key (§5.1): the folder's slots keep the places they hold in the draw order now, and are
        /// reordered among those places by the skeleton-wide rule (unlisted slots keep their setup place within the
        /// folder, the listed ones fill the rest in the key's order).
        /// </summary>
        public static void ApplyFolderOrder(Skeleton sk, IList<string> slots, IList<string> order)
        {
            var inFolder = new HashSet<string>();
            foreach (var id in slots) if (id != null) inFolder.Add(id);
            var places = new List<int>();
            for (int i = 0; i < sk.DrawOrder.Count; i++) if (sk.DrawOrder[i].Data.Id != null && inFolder.Contains(sk.DrawOrder[i].Data.Id)) places.Add(i);
            if (places.Count < 2) return;
            // The folder's slots in setup (document) order.
            var setup = new Dictionary<Slot, int>();
            for (int i = 0; i < sk.Slots.Count; i++) setup[sk.Slots[i]] = i;
            var members = new List<Slot>();
            foreach (var p in places) members.Add(sk.DrawOrder[p]);
            members.Sort((a, b) => setup[a].CompareTo(setup[b]));
            var listed = new List<Slot>();
            foreach (var id in order)
            {
                var slot = sk.SlotById(id);
                if (slot != null && inFolder.Contains(id) && !listed.Contains(slot)) listed.Add(slot);
            }
            var placed = new HashSet<Slot>(listed);
            var outArr = new Slot[members.Count];
            for (int i = 0; i < members.Count; i++) outArr[i] = placed.Contains(members[i]) ? null : members[i];
            int next = 0;
            for (int i = 0; i < outArr.Length && next < listed.Count; i++) if (outArr[i] == null) outArr[i] = listed[next++];
            var drawOrder = new List<Slot>(sk.DrawOrder);
            for (int i = 0; i < places.Count; i++) drawOrder[places[i]] = outArr[i];
            sk.DrawOrder = drawOrder;
        }

        /// <summary>Event keys crossed when total time moves from prev (exclusive) to next (inclusive) (§5.2).</summary>
        public static List<FiredEvent> EventsBetween(Document doc, AnimationData anim, double prev, double next, bool loop)
        {
            var o = new List<FiredEvent>();
            if (anim.Events.Count == 0 || next <= prev) return o;
            double d = anim.ComputedDuration();
            foreach (var k in anim.Events)
            {
                var ev = doc.EventById(k.Event);
                if (ev == null) continue;
                if (!loop || d <= 0)
                {
                    if (k.Time > prev && k.Time <= next) o.Add(Make(k, ev, anim));
                    continue;
                }
                double first = Math.Floor(prev / d), lastC = Math.Floor(next / d);
                for (double c = first; c <= lastC; c++)
                {
                    double at = c * d + k.Time;
                    if (at > prev && at <= next) o.Add(Make(k, ev, anim));
                }
            }
            return o;
        }

        static FiredEvent Make(EventKey k, EventData ev, AnimationData anim) => new FiredEvent
        {
            Name = ev.Name,
            Id = ev.Id,
            Time = k.Time,
            Int = k.Int ?? ev.Int,
            Float = k.Float ?? ev.Float,
            String = k.String ?? ev.String,
            Audio = string.IsNullOrEmpty(ev.Audio) ? null : ev.Audio,
            Volume = ev.Volume,
            Animation = anim.Name,
        };

        /// <summary>Pose with an animation (or the setup pose) at a time, with particles brought there deterministically.</summary>
        public static void Seek(Skeleton sk, AnimationData anim, double time)
        {
            void Pose(double t)
            {
                sk.SetToSetupPose();
                if (anim != null) Apply(sk, anim, t);
                sk.UpdateWorldTransform();
            }
            sk.SeekParticles(time, Pose);
            Pose(time);
        }
    }
}
