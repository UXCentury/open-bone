using System;
using System.Collections.Generic;
using System.Threading;

namespace OpenBone
{
    public sealed class TrackEntry
    {
        static long _counter;
        /// <summary>Owner id for the sounds this entry starts.</summary>
        public readonly string Uid = "entry_" + Interlocked.Increment(ref _counter);
        public readonly AnimationData Animation;
        public bool Loop;
        /// <summary>Total elapsed time (seconds, unwrapped).</summary>
        public double Time;
        public double PrevTime = -1e-6;
        public double Speed = 1;
        public double Alpha = 1;
        /// <summary>The entry this one is fading in over (which may itself still be fading in over an older one).</summary>
        public TrackEntry MixingFrom;
        public double MixTime, MixDuration;
        /// <summary>How the fade-in weight eases over <see cref="MixDuration"/>: linear or a bezier, like key curves.</summary>
        public Curve MixCurve = Curve.Linear;
        public double CompletedLoops;
        /// <summary>
        /// Add this entry's change from the setup pose on top of the tracks below instead of replacing their pose: bone
        /// x, y, rotation, scale and shear add (times <see cref="Alpha"/>); other keys (colours, attachments, constraint
        /// values) blend in by <see cref="Alpha"/> as on any track. A fade on the track mixes the additive poses of its
        /// entries; this entry's flag decides for the whole fade. Root motion records only non-additive entries.
        /// </summary>
        public bool Additive;

        public TrackEntry(AnimationData animation, bool loop)
        {
            Animation = animation;
            Loop = loop;
        }

        public double Duration => Animation.ComputedDuration();
        public double LocalTime => Animations.LocalTime(Animation, Time, Loop);
        public bool IsComplete => !Loop && Time >= Duration;

        /// <summary>The eased fade-in weight, 0..1 (1 once the fade is over or when there is none).</summary>
        public double MixWeight
        {
            get
            {
                if (MixingFrom == null) return 1;
                double md = MixDuration == 0 || double.IsNaN(MixDuration) ? 1 : MixDuration;
                // Clamped: an overshooting curve (backOut) mustn't push the mix past either pose.
                return Math.Min(1, Math.Max(0, MathUtil.EvalCurve(MixCurve ?? Curve.Linear, Math.Min(1, MixTime / md))));
            }
        }
    }

    /// <summary>Plays animations on numbered tracks with cross-fading (runtime/animation-state.ts).</summary>
    public sealed partial class AnimationState
    {
        sealed class Queued
        {
            public int Track;
            public TrackEntry Entry;
            public double Delay, Mix;
        }

        public readonly Skeleton Skeleton;
        public readonly List<TrackEntry> Tracks = new List<TrackEntry>();
        readonly List<Queued> _queue = new List<Queued>();
        public double DefaultMix = 0.2;
        /// <summary>Curve new fades use unless one is given: linear or a bezier.</summary>
        public Curve DefaultMixCurve = Curve.Linear;
        public readonly AudioDirector Audio;

        /// <summary>Interrupted fades kept fading out at most this deep; older ones are dropped.</summary>
        const int MaxMixChain = 8;

        static void TrimChain(TrackEntry e)
        {
            var n = e;
            for (int depth = 1; n.MixingFrom != null; depth++, n = n.MixingFrom)
                if (depth >= MaxMixChain)
                {
                    n.MixingFrom = null;
                    break;
                }
        }

        public event Action<FiredEvent, int> Event;
        public event Action<TrackEntry, int> Start;
        public event Action<TrackEntry, int> Complete;
        public event Action<AudioCommand> AudioCommand;

        public AnimationState(Skeleton skeleton)
        {
            Skeleton = skeleton;
            Audio = new AudioDirector(skeleton.Doc, c => AudioCommand?.Invoke(c));
        }

        void EndEntry(TrackEntry e, double fade = 0)
        {
            if (e != null) Audio.StopOwner(e.Uid, fade);
        }

        AnimationData Resolve(string anim) => Skeleton.Doc.FindAnimation(anim) ?? throw new ArgumentException($"Animation \"{anim}\" not found");

        TrackEntry Get(int track) => track < Tracks.Count ? Tracks[track] : null;

        void Put(int track, TrackEntry e)
        {
            while (Tracks.Count <= track) Tracks.Add(null);
            Tracks[track] = e;
        }

        /// <summary>
        /// Play an animation on a track, fading from what it plays now over <paramref name="mix"/> seconds (default
        /// <see cref="DefaultMix"/>) with <paramref name="curve"/> (default <see cref="DefaultMixCurve"/>). A fade that is
        /// still running keeps fading out underneath, so interrupting a fade doesn't pop.
        /// </summary>
        public TrackEntry SetAnimation(int track, string animation, bool loop = true, double? mix = null, Curve curve = null) => SetAnimation(track, Resolve(animation), loop, mix, curve);

        /// <inheritdoc cref="SetAnimation(int, string, bool, double?, Curve)"/>
        public TrackEntry SetAnimation(int track, AnimationData animation, bool loop = true, double? mix = null, Curve curve = null)
        {
            double m = mix ?? DefaultMix;
            var entry = new TrackEntry(animation, loop);
            var cur = Get(track);
            EndEntry(cur, m);
            entry.MixCurve = curve ?? DefaultMixCurve;
            if (cur != null && m > 0)
            {
                entry.MixingFrom = cur;
                entry.MixDuration = m;
                TrimChain(entry);
            }
            Put(track, entry);
            _queue.RemoveAll(q => q.Track == track);
            Start?.Invoke(entry, track);
            return entry;
        }

        /// <summary>Queue an animation after the current one completes (non-looping) or after delay seconds.</summary>
        public TrackEntry AddAnimation(int track, string animation, bool loop = true, double delay = 0, double? mix = null, Curve curve = null)
        {
            var entry = new TrackEntry(Resolve(animation), loop) { MixCurve = curve ?? DefaultMixCurve };
            if (Get(track) == null)
            {
                Put(track, entry);
                Start?.Invoke(entry, track);
            }
            else _queue.Add(new Queued { Track = track, Entry = entry, Delay = delay, Mix = mix ?? DefaultMix });
            return entry;
        }

        public void ClearTrack(int track)
        {
            EndEntry(Get(track));
            if (track < Tracks.Count) Tracks[track] = null;
        }

        public void ClearTracks()
        {
            Tracks.Clear();
            _queue.Clear();
            Audio.StopAll();
        }

        public void Update(double dt)
        {
            Audio.Update(dt);
            for (int track = 0; track < Tracks.Count; track++)
            {
                var e = Tracks[track];
                if (e == null) continue;
                e.PrevTime = e.Time > 0 ? e.Time : Math.Min(e.PrevTime, e.Time);
                e.Time += dt * e.Speed;
                // Every fade in the chain keeps running; a finished fade lets go of everything under it.
                for (var n = e; n?.MixingFrom != null; n = n.MixingFrom)
                {
                    var from = n.MixingFrom;
                    from.PrevTime = from.Time;
                    from.Time += dt * from.Speed;
                    n.MixTime += dt;
                    if (n.MixTime >= n.MixDuration) n.MixingFrom = null;
                }
                if (dt > 0)
                {
                    AudioDirector.PlayKeys(Audio, e.Animation, e.PrevTime, e.Time, e.Loop, e.Uid);
                    foreach (var ev in Animations.EventsBetween(Skeleton.Doc, e.Animation, e.PrevTime, e.Time, e.Loop))
                    {
                        if (!string.IsNullOrEmpty(ev.Audio)) Audio.Play(ev.Audio, new PlayOptions { Volume = ev.Volume, Owner = e.Uid, Source = "event:" + ev.Name });
                        Event?.Invoke(ev, track);
                    }
                }
                double d = e.Duration;
                if (d > 0)
                {
                    double loops = Math.Floor(e.Time / d);
                    if (e.Loop ? loops > e.CompletedLoops : e.PrevTime < d && e.Time >= d)
                    {
                        e.CompletedLoops = loops;
                        Complete?.Invoke(e, track);
                        if (!e.Loop) EndEntry(e);
                    }
                }
                var q = _queue.Find(x => x.Track == track);
                if (q != null && (q.Delay > 0 ? e.Time >= q.Delay : e.IsComplete || (e.Loop && d > 0 && e.Time >= d)))
                {
                    _queue.Remove(q);
                    EndEntry(e, q.Mix);
                    q.Entry.MixingFrom = e;
                    q.Entry.MixDuration = q.Mix;
                    TrimChain(q.Entry);
                    Tracks[track] = q.Entry;
                    Start?.Invoke(q.Entry, track);
                }
            }
        }

        public void Apply() => Apply(Skeleton);

        public void Apply(Skeleton sk)
        {
            foreach (var e in Tracks)
            {
                if (e == null) continue;
                // The chain of fades, newest first; applied oldest first, each over the ones before it (see MixChain).
                var chain = new List<TrackEntry>();
                for (var n = e; n != null; n = n.MixingFrom) chain.Add(n);
                // part: 0 = every timeline, 1 = bone timelines only, 2 = the rest. Root motion records non-additive entries only.
                void Play(int part, double alpha, bool record)
                {
                    List<Timeline> Part(AnimationData a) => part == 0 ? a.Timelines : part == 1 ? Animations.SplitBoneTimelines(a).Bones : Animations.SplitBoneTimelines(a).Others;
                    if (chain.Count == 1)
                    {
                        if (record) sk.RootMotion?.Record(e.Animation, e.PrevTime, e.Time, e.Loop, e.Alpha);
                        Animations.Apply(sk, e.Animation, Part(e.Animation), e.LocalTime, alpha);
                        return;
                    }
                    var links = new MixLink[chain.Count];
                    for (int i = 0; i < chain.Count; i++) links[i] = new MixLink { Animations = new[] { chain[i].Animation }, Weight = chain[i].MixWeight };
                    for (int i = chain.Count - 1; i >= 0; i--)
                    {
                        var newer = new MixLink[i];
                        Array.Copy(links, newer, i);
                        if (record) sk.RootMotion?.Record(chain[i].Animation, chain[i].PrevTime, chain[i].Time, chain[i].Loop, e.Alpha * (i == chain.Count - 1 ? 1 : links[i].Weight));
                        Animations.Apply(sk, chain[i].Animation, Part(chain[i].Animation), chain[i].LocalTime, alpha, new MixChain { Newer = newer, Weight = links[i].Weight });
                    }
                }
                if (!e.Additive)
                {
                    Play(0, e.Alpha, true);
                    continue;
                }
                // Additive: the chain poses the bones from the setup pose and that change is added; the rest blends by alpha.
                var inherit = new HashSet<string>();
                foreach (var n in chain) inherit.UnionWith(Animations.InheritKeyed(n.Animation, n.LocalTime));
                Animations.ApplyAdditive(sk, e.Alpha, () => Play(1, 1, false), inherit);
                Play(2, e.Alpha, false);
            }
        }
    }
}
