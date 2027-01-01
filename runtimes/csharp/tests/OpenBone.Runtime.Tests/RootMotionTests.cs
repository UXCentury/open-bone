using System;
using System.IO;
using OpenBone.Json;
using Xunit;

namespace OpenBone.Tests
{
    /// <summary>Root motion: a walk keys the hip 0 → 100 over 1 s (and bobs it in y), looping.</summary>
    public class RootMotionTests
    {
        static Document Doc() => DocumentLoader.Load(File.ReadAllBytes(Path.Combine(Conformance.RepoRoot, "runtimes", "csharp", "tests", "OpenBone.Runtime.Tests", "data", "root-motion.obone")));

        static OpenBoneInstance Walker(out RootMotion rm, bool y = false)
        {
            var inst = new OpenBoneInstance(Doc());
            rm = new RootMotion(inst.Skeleton, "hip") { Y = y };
            inst.Skeleton.RootMotion = rm;
            return inst;
        }

        [Fact]
        public void MovesTheGameObjectAndHoldsTheBone()
        {
            var inst = Walker(out var rm);
            inst.Play("walk");
            double total = 0;
            for (int i = 0; i < 25; i++)
            {
                inst.Advance(0.1);
                var (dx, dy) = rm.Take();
                Assert.Equal(10, dx, 6);
                Assert.Equal(0, dy);
                total += dx;
                var hip = inst.Skeleton.FindBone("hip");
                Assert.Equal(0, hip.X, 9);
                // y is not taken: the bob stays in the pose.
                Assert.InRange(hip.Y, 50 - 1e-9, 55 + 1e-9);
            }
            // 2.5 loops: the wraps keep going forward.
            Assert.Equal(250, total, 6);
        }

        [Fact]
        public void TakesYWhenAsked()
        {
            var inst = Walker(out var rm, y: true);
            inst.Play("walk");
            inst.Advance(0.5);
            var (dx, dy) = rm.Take();
            Assert.Equal(50, dx, 6);
            Assert.Equal(5, dy, 6);
            inst.Advance(0.5);
            (dx, dy) = rm.Take();
            Assert.Equal(-5, dy, 6);
            Assert.Equal(50, inst.Skeleton.FindBone("hip").Y, 9);
        }

        [Fact]
        public void AdvancesNotTakenAddUp()
        {
            var inst = Walker(out var rm);
            inst.Play("walk");
            inst.Advance(0.3);
            inst.Advance(0.3);
            inst.Advance(0.3);
            Assert.Equal(90, rm.Take().X, 6);
            Assert.Equal(0, rm.Take().X);
        }

        [Fact]
        public void CrossFadeBlendsTheMovement()
        {
            var inst = Walker(out var rm);
            inst.Play("walk");
            inst.Advance(0.5);
            rm.Take();
            // Fade to idle (no hip keys) over 1 s: idle doesn't key the hip, so the walk's movement goes on under it.
            inst.AnimationState.SetAnimation(0, "idle", true, 1);
            inst.Advance(0.1);
            Assert.Equal(10, rm.Take().X, 6);
        }

        [Fact]
        public void NoMotionWithoutTheBoneKeyedOrAtZeroStep()
        {
            var inst = Walker(out var rm);
            inst.Play("idle");
            inst.Advance(0.5);
            Assert.Equal(0, rm.Take().X);
            inst.Play("walk");
            inst.Advance(0);
            Assert.Equal(0, rm.Take().X);
        }

        [Fact]
        public void DefaultBoneIsTheRootAndUnknownBonesThrow()
        {
            var inst = new OpenBoneInstance(Doc());
            Assert.Equal("root", inst.Skeleton.BoneById(new RootMotion(inst.Skeleton).Bone).Data.Name);
            Assert.Throws<ArgumentException>(() => new RootMotion(inst.Skeleton, "nope"));
        }

        [Fact]
        public void SkeletonSpaceFollowsTheParentAndTheFlip()
        {
            var inst = Walker(out var rm);
            inst.Play("walk");
            inst.Skeleton.ScaleX = -1;
            inst.Advance(0.1);
            // hip's parent is the root bone, under the flipped skeleton: the walk goes left.
            Assert.Equal(-10, rm.TakeInSkeleton(inst.Skeleton).X, 6);
        }

        [Fact]
        public void DelayedTimelineMovesFromItsFirstKey()
        {
            // Over the walk: nothing until 0.6 s, and the end of its loop still counts.
            const string late = @"{""id"":""late"",""name"":""late"",""duration"":1,""timelines"":[{""target"":""bone"",""id"":""bone_3cyxh02"",""property"":""x"",""delayed"":true,""keys"":[{""time"":0.6,""value"":0,""curve"":""linear""},{""time"":1,""value"":-40,""curve"":""linear""}]}]},";
            const string list = "\"animations\": [";
            var json = File.ReadAllText(Path.Combine(Conformance.RepoRoot, "runtimes", "csharp", "tests", "OpenBone.Runtime.Tests", "data", "root-motion.obone"));
            var inst = new OpenBoneInstance(DocumentLoader.FromJson(json.Insert(json.IndexOf(list, StringComparison.Ordinal) + list.Length, late)));
            var rm = new RootMotion(inst.Skeleton, "hip");
            inst.Skeleton.RootMotion = rm;
            inst.Play("walk");
            inst.AnimationState.SetAnimation(1, "late", true);
            foreach (var want in new[] { 25.0, 25, -15, -25, 25 })
            {
                inst.Advance(0.25);
                Assert.Equal(want, rm.Take().X, 6);
            }
        }

        [Fact]
        public void DisplacementCountsWraps()
        {
            var doc = Doc();
            var walk = doc.FindAnimation("walk");
            var tl = walk.Timelines.Find(t => t.Target == "bone" && t.Property == "x");
            Assert.Equal(150, RootMotion.Displacement(walk, tl, 0.25, 1.75, true), 6);
            Assert.Equal(75, RootMotion.Displacement(walk, tl, 0.25, 1.75, false), 6);
            Assert.Equal(0, RootMotion.Displacement(walk, tl, 0.4, 0.4, true));
        }
    }
}
