package com.openbone.conformance;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.openbone.runtime.Bone;
import com.openbone.runtime.Skeleton;
import com.openbone.runtime.data.DocumentLoader;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Random;
import org.junit.jupiter.api.Test;

/** Two-bone IK with uneven scale, shear and mirroring on the upper bone or above it. */
class UnevenIkTest {
  private static String bone(String name, String parent, double length, double x, double y, double rotation, double scaleX, double scaleY, double shearX, double shearY) {
    return String.format(Locale.ROOT, "{\"id\":\"%s\",\"name\":\"%s\",\"parent\":%s,\"length\":%s,\"x\":%s,\"y\":%s,\"rotation\":%s,\"scaleX\":%s,\"scaleY\":%s,\"shearX\":%s,\"shearY\":%s,\"inherit\":\"normal\"}",
        name, name, parent == null ? "null" : "\"" + parent + "\"", length, x, y, rotation, scaleX, scaleY, shearX, shearY);
  }

  /** The tip of an arm (base, upper, lower), reaching for {@code goal} unless it is null. */
  private static double[] arm(String base, String upper, String lower, double[] goal, boolean bendPositive, boolean stretch) {
    String bones = base + "," + upper + "," + lower;
    String ik = "";
    if (goal != null) {
      bones += "," + bone("goal", null, 0, goal[0], goal[1], 0, 1, 1, 0, 0);
      ik = "{\"id\":\"ik\",\"name\":\"ik\",\"bones\":[\"upper\",\"lower\"],\"target\":\"goal\",\"mix\":1,\"bendPositive\":" + bendPositive + ",\"stretch\":" + stretch + "}";
    }
    String doc = "{\"format\":\"openbone\",\"version\":1,\"name\":\"arm\",\"width\":100,\"height\":100,\"originX\":0,\"originY\":0,\"background\":null,\"fps\":30,\"images\":[],"
        + "\"skeleton\":{\"bones\":[" + bones + "],\"slots\":[],\"skins\":[{\"id\":\"skin_default\",\"name\":\"default\",\"attachments\":{}}],\"ik\":[" + ik + "],\"transform\":[],\"path\":[],\"physics\":[]},"
        + "\"events\":[],\"animations\":[],\"stateMachines\":[],\"scripts\":[]}";
    Skeleton sk = new Skeleton(DocumentLoader.load(doc.getBytes(StandardCharsets.UTF_8)));
    sk.setToSetupPose();
    sk.updateWorldTransform();
    Bone b = sk.findBone("lower");
    return new double[] {b.world.x + b.world.a * b.data.length, b.world.y + b.world.c * b.data.length};
  }

  private static double[] stretchedArm(double x, double y, boolean bendPositive, boolean stretch) {
    return arm(bone("base", null, 5, 0, 0, 0, 1, 1, 0, 0), bone("upper", "base", 10, 0, 0, 0, 2, 1, 0, 0),
        bone("lower", "upper", 10, 10, 0, 0, 1, 1, 0, 0), new double[] {x, y}, bendPositive, stretch);
  }

  @Test
  void reachesTheTargetWhenTheUpperBoneIsStretched() {
    for (boolean bend : new boolean[] {true, false}) {
      double[] tip = stretchedArm(20, 10, bend, false);
      assertEquals(20, tip[0], 5e-4);
      assertEquals(10, tip[1], 5e-4);
    }
  }

  @Test
  void reachesEveryPoseTheArmCanTake() {
    Random r = new Random(3);
    for (int i = 0; i < 300; i++) {
      String base = bone("base", null, 5, 0, 0, n(r, -180, 180), n(r, 0.4, 2.5) * (r.nextDouble() < 0.3 ? -1 : 1), n(r, 0.4, 2.5), 0, n(r, -25, 25));
      double usx = n(r, 0.4, 2.5), usy = n(r, 0.4, 2.5), ush = n(r, -20, 20);
      double ly = n(r, -3, 3), lsx = n(r, 0.5, 2), lsh = n(r, -20, 20);
      double[] goal = arm(base, bone("upper", "base", 10, 0, 0, n(r, -180, 180), usx, usy, ush, 0),
          bone("lower", "upper", 10, 10, ly, n(r, -180, 180), lsx, 1, lsh, 0), null, true, false);
      double[] tip = arm(base, bone("upper", "base", 10, 0, 0, 0, usx, usy, ush, 0),
          bone("lower", "upper", 10, 10, ly, 0, lsx, 1, lsh, 0), goal, r.nextBoolean(), false);
      double off = Math.hypot(tip[0] - goal[0], tip[1] - goal[1]);
      assertTrue(off < 1e-3, "arm " + i + " misses by " + off);
    }
  }

  private static double n(Random r, double a, double b) {
    return a + r.nextDouble() * (b - a);
  }

  @Test
  void pointsAtATargetOutOfReachAndStretchesToItWhenAsked() {
    double[] tip = stretchedArm(300, 0, true, false);
    assertEquals(40, tip[0], 5e-3);
    assertEquals(0, tip[1], 5e-3);
    assertEquals(300, stretchedArm(300, 0, true, true)[0], 5e-3);
  }
}
