using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using OpenBone.Json;
using Xunit;

namespace OpenBone.Tests
{
    /// <summary>
    /// Draw order folders (§5.1), bounding circles (§8.10, §9.5), nested skeletons (§7.6, §13) and the runtime version
    /// check (§2 step 1).
    /// </summary>
    public class FoldersCirclesNestedTests
    {
        static Document Load(string path) => DocumentLoader.Load(File.ReadAllBytes(Path.Combine(Conformance.RepoRoot, path)));

        static string Order(Skeleton sk) => string.Join(",", sk.DrawOrder.Select(s => s.Data.Name));

        // ---------------- Draw order folders ----------------

        [Fact]
        public void LoaderReadsFolderSlots()
        {
            var doc = Load("conformance/fixtures/foldersAndCircles.obone");
            var swap = doc.FindAnimation("swap");
            var wide = swap.Timelines.Single(t => t.Target == "drawOrder" && t.Id == "skeleton");
            var folder = swap.Timelines.Single(t => t.Target == "drawOrder" && t.Id == "body/arms");
            Assert.Null(wide.Slots);
            Assert.Equal(4, folder.Slots.Count);
        }

        [Fact]
        public void FolderKeysReorderOnlyTheFolderAmongItsPlaces()
        {
            var doc = Load("conformance/fixtures/foldersAndCircles.obone");
            var sk = new Skeleton(doc);
            const string rest = ",head,headHit,ballHit,fistHit,torsoHit";
            Assert.Equal("armL,torso,prop,armR" + rest, Order(sk));

            // folderOnly at 0: [armR, torso, armL]; prop (unlisted) keeps its place in the folder.
            sk.SetToSetupPose();
            Animations.Apply(sk, doc.FindAnimation("folderOnly"), 0);
            Assert.Equal("armR,torso,prop,armL" + rest, Order(sk));
            // At 0.5: [torso] alone, which fills the only free place: the setup order.
            sk.SetToSetupPose();
            Animations.Apply(sk, doc.FindAnimation("folderOnly"), 0.6);
            Assert.Equal("armL,torso,prop,armR" + rest, Order(sk));

            // swap at 1: the skeleton-wide key puts the head first, then the folder (key 0.5) reorders within its places.
            sk.SetToSetupPose();
            Animations.Apply(sk, doc.FindAnimation("swap"), 1);
            Assert.Equal("head,armL,armR,prop,torso,headHit,ballHit,fistHit,torsoHit", Order(sk));
            // A weak mix (alpha < 0.5) leaves the draw order alone.
            sk.SetToSetupPose();
            Animations.Apply(sk, doc.FindAnimation("swap"), 1, 0.4);
            Assert.Equal("armL,torso,prop,armR" + rest, Order(sk));
        }

        [Fact]
        public void FolderOrderSkipsForeignAndDuplicateSlots()
        {
            var doc = Load("conformance/fixtures/foldersAndCircles.obone");
            var sk = new Skeleton(doc);
            var folder = doc.FindAnimation("swap").Timelines.Single(t => t.Id == "body/arms").Slots;
            string Id(string name) => sk.FindSlot(name).Data.Id;
            Animations.ApplyFolderOrder(sk, folder, new[] { Id("head"), Id("prop"), Id("prop"), Id("armL"), "nope" });
            Assert.Equal("prop,torso,armL,armR,head,headHit,ballHit,fistHit,torsoHit", Order(sk));
            // Fewer than two folder slots in the draw order: nothing happens.
            sk.SetToSetupPose();
            Animations.ApplyFolderOrder(sk, new[] { Id("armL"), "missing" }, new[] { Id("armL") });
            Assert.Equal("armL,torso,prop,armR,head,headHit,ballHit,fistHit,torsoHit", Order(sk));
        }

        // ---------------- Bounding circles ----------------

        [Fact]
        public void BoundingCircleFollowsTheBoneTransform()
        {
            var doc = Load("conformance/fixtures/foldersAndCircles.obone");
            var sk = new Skeleton(doc);
            var slot = sk.FindSlot("headHit");
            var att = (BoundingBoxAttachment)sk.GetAttachment(slot);
            Assert.NotNull(att.Circle);
            Assert.Equal(20, att.Circle.Radius);
            var w = slot.Bone.World;
            var c = sk.BoundingCircle(slot, att);
            w.Apply(15, 0, out var cx, out var cy);
            Assert.Equal(cx, c[0], 9);
            Assert.Equal(cy, c[1], 9);
            Assert.Equal(20 * Math.Sqrt(Math.Abs(w.A * w.D - w.B * w.C)), c[2], 9);
            Assert.Equal(20 * Math.Sqrt(1.5 * 0.8), c[2], 9);

            var b = sk.BoundingBoxes();
            var box = b.Boxes.Single(x => x.Slot == slot);
            Assert.Empty(box.Vertices);
            Assert.Equal(c, box.Circle);
            Assert.Equal(c[0] - c[2], box.MinX, 9);
            Assert.Equal(c[1] + c[2], box.MaxY, 9);
            Assert.Null(b.Boxes.Single(x => x.Slot.Name == "torsoHit").Circle);
        }

        [Fact]
        public void CircleQueriesPointAndSegment()
        {
            var doc = Load("conformance/fixtures/foldersAndCircles.obone");
            var sk = new Skeleton(doc);
            var b = sk.BoundingBoxes();
            var ball = b.Boxes.Single(x => x.Slot.Name == "ballHit");
            double cx = ball.Circle[0], cy = ball.Circle[1], r = ball.Circle[2];
            Assert.Equal(24, r, 9); // radius 12 on a bone scaled by 2
            // Inside the circle near the edge of its box diagonal: out; inside the radius: in.
            Assert.Contains(ball, b.ContainsPointAll(cx + r * 0.99, cy));
            Assert.DoesNotContain(ball, b.ContainsPointAll(cx + r * 0.75, cy + r * 0.75));
            Assert.DoesNotContain(ball, b.ContainsPointAll(cx + r * 1.01, cy));
            // A segment through the centre, one passing within the radius, one passing outside (its box overlaps).
            Assert.Contains(ball, b.IntersectsSegmentAll(cx - 100, cy, cx + 100, cy));
            Assert.Contains(ball, b.IntersectsSegmentAll(cx - 100, cy + r * 0.9, cx + 100, cy + r * 0.9));
            Assert.DoesNotContain(ball, b.IntersectsSegmentAll(cx + r * 0.8, cy + r * 1.1, cx + r * 1.1, cy + r * 0.8));
            Assert.Equal(0, SkeletonBounds.SegmentDistanceSq(0, 0, -1, 0, 1, 0), 12);
            Assert.Equal(4, SkeletonBounds.SegmentDistanceSq(3, 0, -1, 0, 1, 0), 12);
            Assert.Equal(1, SkeletonBounds.SegmentDistanceSq(0, 1, 0, 0, 0, 0), 12);
        }

        /// <summary>A document with one bounding box on the root bone: a circle (radius 10 at the origin) or a 10×10 square.</summary>
        static Document Box(bool circle)
        {
            string att = circle
                ? @"{""type"":""boundingBox"",""name"":""hit"",""vertices"":[],""circle"":{""x"":0,""y"":0,""radius"":10}}"
                : @"{""type"":""boundingBox"",""name"":""hit"",""vertices"":[-5,-5,5,-5,5,5,-5,5]}";
            return DocumentLoader.FromJson(@"{""format"":""openbone"",""version"":2,""requires"":[""boundingCircles""],""name"":""b"",""width"":100,""height"":100,""originX"":0,""originY"":0,""fps"":30,""images"":[],
""skeleton"":{""bones"":[{""id"":""bone_root"",""name"":""root"",""parent"":null,""length"":0,""x"":0,""y"":0,""rotation"":0,""scaleX"":1,""scaleY"":1,""shearX"":0,""shearY"":0,""inherit"":""normal""}],
""slots"":[{""id"":""slot_hit"",""name"":""hit"",""bone"":""bone_root"",""color"":""#ffffff"",""attachment"":""hit"",""blend"":""normal""}],
""skins"":[{""id"":""skin_default"",""name"":""default"",""attachments"":{""slot_hit"":{""hit"":" + att + @"}}}],""ik"":[],""transform"":[],""path"":[],""physics"":[]},
""events"":[],""animations"":[],""stateMachines"":[],""scripts"":[]}");
        }

        static SkeletonBounds At(Document doc, double x, double y)
        {
            var sk = new Skeleton(doc) { X = x, Y = y };
            sk.UpdateWorldTransform();
            return sk.BoundingBoxes();
        }

        [Fact]
        public void CircleOverlapsCircleAndPolygon()
        {
            var circle = Box(true);
            var square = Box(false);
            var a = At(circle, 0, 0);
            Assert.NotNull(a.Boxes[0].Circle);
            // Circle–circle: centres 19 apart touch (radii 10 + 10), 21 apart don't.
            Assert.NotNull(a.IntersectsBounds(At(circle, 19, 0)));
            Assert.Null(a.IntersectsBounds(At(circle, 15, 15)));
            Assert.NotNull(a.IntersectsBounds(At(circle, 14, 14)));
            // Circle–polygon: an edge within the radius, a corner within it, a corner just outside (boxes overlap).
            Assert.NotNull(a.IntersectsBounds(At(square, 14, 0)));
            Assert.Null(a.IntersectsBounds(At(square, 16, 0)));
            Assert.NotNull(a.IntersectsBounds(At(square, 12, 12)));
            Assert.Null(a.IntersectsBounds(At(square, 13, 13)));
            // Both directions, and the centre inside a big polygon.
            Assert.NotNull(At(square, 12, 12).IntersectsBounds(a));
            Assert.Null(At(square, 13, 13).IntersectsBounds(a));
            Assert.NotNull(At(square, 0, 0).IntersectsBounds(a));
        }

        [Fact]
        public void HitTestUsesTheExactCircle()
        {
            var doc = Box(true);
            var sk = new Skeleton(doc);
            var slot = sk.FindSlot("hit");
            // Between two of the outline's 32 points, just inside the radius: outside the polygon, inside the circle.
            double t = Math.PI / 32;
            double x = Math.Cos(t) * 9.99, y = Math.Sin(t) * 9.99;
            var outline = sk.HitPolygon(slot);
            Assert.Equal(64, outline.Length);
            Assert.Equal(10, outline[0], 5);
            Assert.False(MathUtil.PointInPolygon(x, y, outline));
            Assert.True(sk.HitTest(slot, x, y));
            Assert.False(sk.HitTest(slot, 10.01, 0));
        }

        [Fact]
        public void ListenerOnACircleFires()
        {
            var doc = Load("conformance/fixtures/foldersAndCircles.obone");
            var inst = new OpenBoneInstance(doc);
            var sm = inst.UseStateMachine("hits");
            inst.Advance(0);
            var ball = inst.Skeleton.FindSlot("ballHit");
            var c = inst.Skeleton.BoundingCircle(ball, (BoundingBoxAttachment)inst.Skeleton.GetAttachment(ball));
            inst.Pointer("down", c[0] + c[2] * 0.95, c[1]);
            inst.Advance(1.0 / 60);
            Assert.Equal(true, sm.GetInput("go"));
        }

        // ---------------- Nested skeletons ----------------

        static Document Nested() => Load("conformance/fixtures/nested.obone");

        static void Pose(Skeleton sk, AnimationData anim = null, double t = 0)
        {
            sk.SetToSetupPose();
            if (anim != null) Animations.Apply(sk, anim, t);
            sk.UpdateWorldTransform();
        }

        [Fact]
        public void LoaderReadsNestedRecords()
        {
            var doc = Nested();
            Assert.Equal(4, doc.Skeleton.Nested.Count);
            var flag = doc.Skeleton.Nested[0];
            Assert.Equal("flag", flag.Name);
            Assert.Equal(1.5, flag.Speed);
            Assert.Equal(0.2, flag.Offset);
            Assert.True(flag.Loop);
            Assert.False(doc.Skeleton.Nested[2].Loop);
            Assert.Equal(9, flag.Bones.Count);
            Assert.Single(flag.Constraints);
        }

        [Fact]
        public void HiddenHostHidesBonesSlotsAndConstraints()
        {
            var doc = Nested();
            var sk = new Skeleton(doc);
            Pose(sk);
            Assert.True(sk.FindBone("flag/tip").Active);
            Assert.True(sk.FindBone("flag/star/spin").Active);
            Assert.Contains(sk.DrawList(), d => d.Slot.Name == "flag/cloth");

            // "drop" keys the hand slot's attachment off: the whole flag (and the star in it) goes.
            Pose(sk, doc.FindAnimation("drop"), 0);
            Assert.False(sk.FindBone("flag").Active);
            Assert.False(sk.FindBone("flag/star/spin").Active);
            Assert.True(sk.FindBone("flag").SkinActive);
            Assert.DoesNotContain(sk.DrawList(), d => d.Slot.Name.StartsWith("flag/"));
            Assert.Contains(sk.DrawList(), d => d.Slot.Name.StartsWith("banner/"));
            Assert.True(sk.FindBone("banner/tip").Active);

            // Shown again on the next frame without the key.
            Pose(sk);
            Assert.True(sk.FindBone("flag").Active);

            // Hiding only the inner star's host hides the star but not the flag.
            var march = doc.FindAnimation("march");
            Pose(sk, march, 1.0);
            Assert.False(sk.FindBone("banner/root").Active);
            Assert.True(sk.FindBone("flag/root").Active);
        }

        [Fact]
        public void NestedClocksAdvanceBySpeedFromTheirOffset()
        {
            var sk = new Skeleton(Nested());
            Assert.Equal(0.2, sk.GetNestedTime("flag"), 12);
            Assert.Equal(0, sk.GetNestedTime("banner"), 12);
            sk.Update(0.1);
            Assert.Equal(0.35, sk.GetNestedTime("flag"), 12);
            Assert.Equal(0.1, sk.GetNestedTime("banner"), 12);
            Assert.Equal(0.05, sk.GetNestedTime("flag/star"), 12);
            sk.Update(0);
            sk.Update(-1);
            Assert.Equal(0.35, sk.GetNestedTime("flag"), 12);
            sk.SetNestedTime(sk.Doc.Skeleton.Nested[0].Id, 3);
            Assert.Equal(3, sk.GetNestedTime("flag"), 12);
        }

        [Fact]
        public void NestedAnimationPlaysAtItsClock()
        {
            var sk = new Skeleton(Nested());
            // wave: tip y 85 → 60 at 0.6 → 85 at 1.2, looping.
            sk.SetNestedTime("flag", 0.6);
            Pose(sk);
            Assert.Equal(60, sk.FindBone("flag/tip").Y, 9);
            sk.SetNestedTime("flag", 1.8);
            Pose(sk);
            Assert.Equal(60, sk.FindBone("flag/tip").Y, 9);
            // The banner doesn't loop: it holds the end.
            sk.SetNestedTime("banner", 1.8);
            Pose(sk);
            Assert.Equal(85, sk.FindBone("banner/tip").Y, 9);
            // Sequences keep following the outer animation's time.
            sk.SetToSetupPose();
            Animations.Apply(sk, sk.Doc.FindAnimation("march"), 0.3);
            sk.UpdateWorldTransform();
            Assert.Equal(0.3, sk.AnimationTime);
        }

        [Fact]
        public void SetNestedAnimationSwitchesRestartsAndValidates()
        {
            var doc = Nested();
            var sk = new Skeleton(doc);
            sk.Update(0.5);
            sk.SetNestedAnimation("flag", "rest");
            Assert.Equal(0, sk.GetNestedTime("flag"));
            Pose(sk);
            Assert.Equal(40, sk.FindBone("flag/tip").X, 9);
            sk.SetNestedTime("flag", 0.4);
            sk.SetNestedAnimation("flag", "flag/wave", false);
            Assert.Equal(0.4, sk.GetNestedTime("flag"), 12);
            sk.SetNestedAnimation("flag", doc.FindAnimation("flag/rest").Id);
            sk.SetNestedAnimation("flag", null);
            Pose(sk);
            Assert.Equal(sk.FindBone("flag/tip").Data.Y, sk.FindBone("flag/tip").Y, 9);

            var e = Assert.Throws<ArgumentException>(() => sk.SetNestedAnimation("flag", "march"));
            Assert.Equal("\"march\" is not an animation of the nested skeleton \"flag\"", e.Message);
            Assert.Throws<ArgumentException>(() => sk.SetNestedAnimation("flag", "banner/wave"));
            var e2 = Assert.Throws<ArgumentException>(() => sk.SetNestedAnimation("nope", "wave"));
            Assert.Equal("Nested skeleton \"nope\" not found. Nested skeletons: flag, flag/star, banner, banner/star", e2.Message);
            Assert.Throws<ArgumentException>(() => sk.GetNestedTime("nope"));
            Assert.Throws<ArgumentException>(() => sk.SetNestedTime("nope", 1));
        }

        [Fact]
        public void PlaybackStateKeepsNestedClocksAndAnimations()
        {
            var doc = Nested();
            var a = new OpenBoneInstance(doc);
            a.Play("march");
            a.Advance(0.3);
            a.Skeleton.SetNestedAnimation("flag", "rest", false);
            a.Skeleton.SetNestedAnimation("banner", null);
            a.Advance(0.25);
            var st = a.SaveState();
            var nested = st.Get("skeleton").Get("nested");
            Assert.Equal(4, nested.Count);
            Assert.Equal(0.2 + 0.55 * 1.5, nested[0].Num("time"), 12);
            Assert.Equal(doc.FindAnimation("flag/rest").Id, nested[0].Str("animation"));
            Assert.True(nested[2].Get("animation").IsNull);
            Assert.Equal(doc.Skeleton.Nested[3].Animation, nested[3].Str("animation"));

            var b = new OpenBoneInstance(doc);
            b.RestoreState(PlaybackState.Parse(st.ToString()));
            Assert.Equal(a.Skeleton.GetNestedTime("flag"), b.Skeleton.GetNestedTime("flag"));
            Assert.Equal(st.Get("skeleton").ToString(), b.SaveState().Get("skeleton").ToString());
            for (int i = 0; i < 30; i++)
            {
                a.Advance(1.0 / 60);
                b.Advance(1.0 / 60);
            }
            Assert.Equal(a.Skeleton.Bones.Select(x => x.World.X + x.World.Y), b.Skeleton.Bones.Select(x => x.World.X + x.World.Y));

            // A document without nested skeletons writes no "nested".
            var plain = new OpenBoneInstance(Load("conformance/fixtures/foldersAndCircles.obone"));
            Assert.False(plain.SaveState().Get("skeleton").Has("nested"));
        }

        // ---------------- Version check ----------------

        const string Body = @"""name"":""v"",""width"":10,""height"":10,""originX"":0,""originY"":0,""fps"":30,""images"":[],""skeleton"":{""bones"":[],""slots"":[],""skins"":[]},""animations"":[]";

        [Fact]
        public void RejectsNewerVersionsAndUnknownFeatures()
        {
            var e = Assert.Throws<OpenBoneFormatException>(() => DocumentLoader.FromJson(@"{""format"":""openbone"",""version"":3," + Body + "}"));
            Assert.Equal("This OpenBone runtime is too old for this file (format version 3; it reads up to 2). Update the OpenBone runtime.", e.Message);
            e = Assert.Throws<OpenBoneFormatException>(() => DocumentLoader.FromJson(@"{""format"":""openbone"",""version"":2,""requires"":[""nestedSkeletons"",""warpDrive"",5,null,""timeTravel""]," + Body + "}"));
            Assert.Equal("This OpenBone runtime is too old for this file: it uses warpDrive, timeTravel. Update the OpenBone runtime.", e.Message);
            // Every known feature loads; a non-array requires is ignored.
            var all = string.Join(",", DocumentLoader.KnownFeatures.Select(f => "\"" + f + "\""));
            Assert.Equal(12, DocumentLoader.KnownFeatures.Count);
            DocumentLoader.FromJson(@"{""format"":""openbone"",""version"":2,""requires"":[" + all + "]," + Body + "}");
            DocumentLoader.FromJson(@"{""format"":""openbone"",""version"":1,""requires"":""warpDrive""," + Body + "}");
        }

        [Fact]
        public void BinaryDocumentsAreCheckedToo()
        {
            // {format: "openbone", version: 2, requires: ["futureThing"]} in the .obonb encoding.
            var strings = new[] { "format", "openbone", "version", "requires", "futureThing" };
            var bytes = new List<byte> { 0x4f, 0x42, 0x4e, 0x42, 1, (byte)strings.Length };
            foreach (var s in strings)
            {
                var b = Encoding.UTF8.GetBytes(s);
                bytes.Add((byte)b.Length);
                bytes.AddRange(b);
            }
            bytes.AddRange(new byte[] { 9, 3, 0, 7, 1, 2, 3, 2, 3, 8, 1, 7, 4 });
            var e = Assert.Throws<OpenBoneFormatException>(() => DocumentLoader.Load(bytes.ToArray()));
            Assert.Equal("This OpenBone runtime is too old for this file: it uses futureThing. Update the OpenBone runtime.", e.Message);
        }

        [Fact]
        public void VersionTwoFixturesLoad()
        {
            foreach (var f in new[] { "clipping", "skinsAndFades", "vertexColors", "foldersAndCircles", "nested", "outlines", "unevenIk", "signedMixes", "lateKeys" })
                Assert.NotNull(Load($"conformance/fixtures/{f}.obone"));
        }
    }
}
