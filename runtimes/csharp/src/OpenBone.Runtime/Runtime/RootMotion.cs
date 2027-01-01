using System;

namespace OpenBone
{
    /// <summary>
    /// Root motion for engine integrations: the translation that animations key on one bone (by default the first root
    /// bone) is taken out of the pose and handed to the game, so a walk cycle moves the game object instead of the
    /// skeleton. Set it with <see cref="Skeleton.RootMotion"/>; after each advance, <see cref="Take"/> gives the
    /// movement since the last call in the bone's parent space (skeleton space for a root bone, y up).
    ///
    /// Each animation that keys the bone's x or y adds its own movement over the frame's time step, loop wraps
    /// included (a looping walk keeps going forward), mixed like the pose: tracks and state machine layers in the
    /// order they apply, each at its weight over what came before. The bone itself is held at its setup position on
    /// the axes taken, so the skeleton stays where the game object is.
    /// </summary>
    public sealed class RootMotion
    {
        /// <summary>The bone whose translation is taken (id).</summary>
        public readonly string Bone;
        /// <summary>Which axes are taken; an axis left out stays in the pose.</summary>
        public bool X = true, Y = true;

        double _frameX, _frameY, _totalX, _totalY;

        /// <summary>Root motion from <paramref name="bone"/> (name or id; null = the first root bone).</summary>
        public RootMotion(Skeleton skeleton, string bone = null)
        {
            Bone b = bone == null ? skeleton.Bones.Find(x => x.Data.Parent == null) : skeleton.FindBone(bone);
            if (b == null) throw new ArgumentException(bone == null ? "The skeleton has no bones" : "Bone \"" + bone + "\" not found");
            Bone = b.Data.Id;
        }

        /// <summary>The movement since the last call (x, y in the bone's parent space), then starts again from zero.</summary>
        public (double X, double Y) Take()
        {
            var r = (_totalX + _frameX, _totalY + _frameY);
            _totalX = _totalY = _frameX = _frameY = 0;
            return r;
        }

        /// <summary>
        /// <see cref="Take"/> turned into skeleton space (y up): through the bone's parent's world transform, or the
        /// skeleton's own scale (flip) for a root bone. Call after the world transforms are up to date.
        /// </summary>
        public (double X, double Y) TakeInSkeleton(Skeleton skeleton)
        {
            var (dx, dy) = Take();
            var parent = skeleton.BoneById(Bone)?.Parent;
            if (parent != null) return (parent.World.A * dx + parent.World.B * dy, parent.World.C * dx + parent.World.D * dy);
            return (skeleton.ScaleX * dx, skeleton.ScaleY * dy);
        }

        /// <summary>Forget movement not taken yet (after a jump in time, a restore or a teleport).</summary>
        public void Reset() => Take();

        internal void BeginFrame()
        {
            _totalX += _frameX;
            _totalY += _frameY;
            _frameX = _frameY = 0;
        }

        /// <summary>
        /// One applied animation: it moves from total time <paramref name="from"/> to <paramref name="to"/> at
        /// <paramref name="weight"/> over the movement before it in this frame.
        /// </summary>
        internal void Record(AnimationData anim, double from, double to, bool loop, double weight)
        {
            if (anim == null || weight <= 0) return;
            Timeline tx = null, ty = null;
            foreach (var tl in anim.Timelines)
            {
                if (tl.Target != "bone" || tl.Id != Bone || tl.Keys.Count == 0 || NotStarted(anim, tl, from, to, loop)) continue;
                if (tl.Property == "x") tx = tl;
                else if (tl.Property == "y") ty = tl;
            }
            double w = Math.Min(1, weight);
            if (tx != null && X) _frameX += (Displacement(anim, tx, from, to, loop) - _frameX) * w;
            if (ty != null && Y) _frameY += (Displacement(anim, ty, from, to, loop) - _frameY) * w;
        }

        /// <summary>Whether a delayed timeline hasn't started anywhere between two total times: then the animation doesn't move the bone.</summary>
        static bool NotStarted(AnimationData anim, Timeline tl, double from, double to, bool loop)
        {
            if (!tl.Delayed) return false;
            double d = anim.ComputedDuration(), first = tl.Keys[0].Time;
            from = Math.Max(0, from);
            to = Math.Max(0, to);
            if (!loop || d <= 0) return Math.Max(from, to) < first;
            // A frame that crosses into the next loop still has the end of the last one to move by.
            double k = Math.Floor(to / d);
            return Math.Floor(from / d) == k && Math.Max(from, to) - k * d < first;
        }

        /// <summary>Hold the bone at its setup position on the axes taken (before world transforms).</summary>
        internal void Hold(Skeleton skeleton)
        {
            var b = skeleton.BoneById(Bone);
            if (b == null) return;
            if (X) b.X = b.Data.X;
            if (Y) b.Y = b.Data.Y;
        }

        /// <summary>How far a timeline's value moves from total time <paramref name="from"/> to <paramref name="to"/>, counting loop wraps.</summary>
        public static double Displacement(AnimationData anim, Timeline tl, double from, double to, bool loop)
        {
            double d = anim.ComputedDuration();
            from = Math.Max(0, from);
            to = Math.Max(0, to);
            if (d <= 0 || to == from) return 0;
            double At(double t) => Animations.SampleNumber(tl.Keys, t);
            if (!loop) return At(Math.Min(to, d)) - At(Math.Min(from, d));
            // Loop count and time in the loop from the same floor, so a time a hair under a loop's end can't land on both sides.
            double kf = Math.Floor(from / d), kt = Math.Floor(to / d);
            double lf = Math.Min(d, Math.Max(0, from - kf * d)), lt = Math.Min(d, Math.Max(0, to - kt * d));
            return At(lt) - At(lf) + (kt - kf) * (At(d) - At(0));
        }
    }
}
