using System;
using System.Globalization;
using Xunit;

namespace OpenBone.Tests
{
    /// <summary>Two-bone IK with uneven scale (runtime spec §7.1), and what the fixtures don't reach of delayed and per-influence keys (§5).</summary>
    public class UnevenIkTests
    {
        static string N(double v) => v.ToString("R", CultureInfo.InvariantCulture);

        static string Bone(string id, string parent, double x, double y, double rotation, double scaleX, double scaleY, double shearX, double shearY) =>
            $"{{\"id\":\"{id}\",\"name\":\"{id}\",\"parent\":{(parent == null ? "null" : "\"" + parent + "\"")},\"length\":10,\"x\":{N(x)},\"y\":{N(y)},\"rotation\":{N(rotation)},\"scaleX\":{N(scaleX)},\"scaleY\":{N(scaleY)},\"shearX\":{N(shearX)},\"shearY\":{N(shearY)},\"inherit\":\"normal\"}}";

        static string Document(string bones, string constraints = "", string animations = "") =>
            "{\"format\":\"openbone\",\"version\":1,\"name\":\"arm\",\"width\":100,\"height\":100,\"images\":[],\"skeleton\":{\"bones\":[" + bones +
            "],\"slots\":[{\"id\":\"s\",\"name\":\"s\",\"bone\":\"upper\"}],\"skins\":[],\"ik\":[" + constraints + "]},\"animations\":[" + animations + "],\"stateMachines\":[]}";

        /// <summary>Where the arm's tip ends up, with IK to <paramref name="goal"/> when given.</summary>
        static (double X, double Y) Tip(string bones, (double X, double Y)? goal, bool bendPositive = true, bool stretch = false)
        {
            string ik = "";
            if (goal != null)
            {
                bones += "," + Bone("goal", null, goal.Value.X, goal.Value.Y, 0, 1, 1, 0, 0);
                ik = $"{{\"id\":\"ik\",\"name\":\"ik\",\"order\":0,\"bones\":[\"upper\",\"lower\"],\"target\":\"goal\",\"mix\":1,\"bendPositive\":{(bendPositive ? "true" : "false")},\"stretch\":{(stretch ? "true" : "false")}}}";
            }
            var sk = new Skeleton(DocumentLoader.FromJson(Document(bones, ik)));
            sk.SetToSetupPose();
            sk.UpdateWorldTransform();
            sk.FindBone("lower").World.Apply(10, 0, out var x, out var y);
            return (x, y);
        }

        static string Stretched => Bone("upper", null, 0, 0, 0, 2, 1, 0, 0) + "," + Bone("lower", "upper", 10, 0, 0, 1, 1, 0, 0);

        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public void ReachesTheTargetWhenTheUpperBoneIsStretched(bool bendPositive)
        {
            var (x, y) = Tip(Stretched, (20, 10), bendPositive);
            Assert.Equal(20, x, 3);
            Assert.Equal(10, y, 3);
        }

        [Fact]
        public void ReachesEveryPoseTheArmCanTake()
        {
            var r = new Random(3);
            double R(double a, double b) => a + r.NextDouble() * (b - a);
            for (int i = 0; i < 300; i++)
            {
                string root = Bone("base", null, 0, 0, R(-180, 180), R(0.4, 2.5) * (r.NextDouble() < 0.3 ? -1 : 1), R(0.4, 2.5), 0, R(-25, 25));
                double usx = R(0.4, 2.5), usy = R(0.4, 2.5), ush = R(-20, 20), ly = R(-3, 3), lsx = R(0.5, 2), lsh = R(-20, 20);
                string Arm(double upper, double lower) => root + "," + Bone("upper", "base", 0, 0, upper, usx, usy, ush, 0) + "," + Bone("lower", "upper", 10, ly, lower, lsx, 1, lsh, 0);
                var goal = Tip(Arm(R(-180, 180), R(-180, 180)), null);
                var tip = Tip(Arm(0, 0), goal, r.NextDouble() < 0.5);
                Assert.True(Math.Abs(tip.X - goal.X) < 1e-3 && Math.Abs(tip.Y - goal.Y) < 1e-3, $"arm {i}: {tip}, goal {goal}");
            }
        }

        [Fact]
        public void PointsAtATargetOutOfReachAndStretchesToItWhenAsked()
        {
            var (x, y) = Tip(Stretched, (300, 0));
            Assert.Equal(40, x, 2);
            Assert.Equal(0, y, 2);
            Assert.Equal(300, Tip(Stretched, (300, 0), true, true).X, 2);
        }

        [Fact]
        public void DelayedInheritKeysCountFromTheirFirstKey()
        {
            var anim = DocumentLoader.FromJson(Document(Stretched, "",
                "{\"id\":\"a\",\"name\":\"a\",\"duration\":1,\"timelines\":[{\"target\":\"bone\",\"id\":\"lower\",\"property\":\"inherit\",\"delayed\":true,\"keys\":[{\"time\":0.5,\"value\":\"noRotationStretch\"}]}]}")).Animations[0];
            Assert.Empty(Animations.InheritKeyed(anim, 0.4));
            Assert.Contains("lower", Animations.InheritKeyed(anim, 0.5));
            Assert.False(Animations.KeyedBy(new[] { anim }, anim.Timelines[0]));
        }

        [Fact]
        public void OffsetsOfTheOtherDeformLayoutEaseOut()
        {
            string Deform(string id, string layout) => $"{{\"id\":\"{id}\",\"name\":\"{id}\",\"duration\":1,\"timelines\":[{{\"target\":\"deform\",\"id\":\"s\",\"attachment\":\"m\",\"property\":\"offsets\"{layout},\"keys\":[{{\"time\":0,\"value\":[4,8]}}]}}]}}";
            var doc = DocumentLoader.FromJson(Document(Stretched, "", Deform("v", "") + "," + Deform("i", ",\"layout\":\"influences\"")));
            var sk = new Skeleton(doc);
            var slot = sk.Slots[0];
            Animations.Apply(sk, doc.Animations[0], 0);
            Animations.Apply(sk, doc.Animations[1], 0, 0.25);
            Assert.Equal(new double[] { 3, 6 }, slot.Deform["m"]);
            Assert.Equal(new double[] { 1, 2 }, slot.DeformInfluences["m"]);
            Animations.Apply(sk, doc.Animations[1], 0);
            Assert.False(slot.Deform.ContainsKey("m"));
            sk.SetToSetupPose();
            Assert.Empty(slot.DeformInfluences);
        }
    }
}
