package com.openbone.conformance;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.openbone.runtime.Animations;
import com.openbone.runtime.Bone;
import com.openbone.runtime.DrawItem;
import com.openbone.runtime.Skeleton;
import com.openbone.runtime.SkeletonBounds;
import com.openbone.runtime.Slot;
import com.openbone.runtime.data.DocumentLoader;
import com.openbone.runtime.data.OpenBoneDocument;
import com.openbone.runtime.data.Requirements;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Draw order folders, bounding circles, nested skeletons and the runtime version check. */
class FoldersCirclesNestedTest {
  private static OpenBoneDocument fixture(String name) throws Exception {
    return DocumentLoader.load(Files.readAllBytes(ConformanceTest.repo().resolve("conformance/fixtures/" + name + ".obone")));
  }

  private static List<String> order(Skeleton sk) {
    List<String> out = new ArrayList<>();
    for (Slot s : sk.drawOrder) out.add(s.name());
    return out;
  }

  // ---------------- Draw order folders ----------------

  @Test
  void folderKeysReorderOnlyTheFoldersSlotsAfterTheSkeletonWideOrder() throws Exception {
    OpenBoneDocument doc = fixture("foldersAndCircles");
    assertEquals(4, doc.animations.get(0).timelines.get(6).slots.length);
    assertNull(doc.animations.get(0).timelines.get(5).slots);
    Skeleton sk = new Skeleton(doc);
    // folderOnly at 0: key [armR, torso, armL] in folder [armL, torso, prop, armR]; prop keeps its place.
    sk.setToSetupPose();
    Animations.apply(sk, doc.findAnimation("folderOnly"), 0, 1);
    assertEquals(List.of("armR", "torso", "prop", "armL", "head", "headHit", "ballHit", "fistHit", "torsoHit"), order(sk));
    // Below half weight a folder key does nothing.
    sk.setToSetupPose();
    Animations.apply(sk, doc.findAnimation("folderOnly"), 0, 0.4);
    assertEquals(List.of("armL", "torso", "prop", "armR", "head", "headHit", "ballHit", "fistHit", "torsoHit"), order(sk));
    // swap at 1: the skeleton-wide key puts head first; the folder key [armL, armR, prop, torso] then reorders the
    // folder's slots within the places they hold.
    sk.setToSetupPose();
    Animations.apply(sk, doc.findAnimation("swap"), 1, 1);
    assertEquals(List.of("head", "armL", "armR", "prop", "torso", "headHit", "ballHit", "fistHit", "torsoHit"), order(sk));
  }

  @Test
  void folderOrderSkipsUnknownAndForeignSlotsAndDuplicates() throws Exception {
    OpenBoneDocument doc = fixture("foldersAndCircles");
    Skeleton sk = new Skeleton(doc);
    sk.setToSetupPose();
    String armL = "slot_li65x77", torso = "slot_9wzi278", prop = "slot_o28lj79", armR = "slot_02xax7a", head = "slot_iiqe37b";
    Animations.applyFolderOrder(sk, new String[] {armL, torso, prop, armR}, new String[] {"nope", head, armR, armR, prop});
    // listed: armR, prop (head is not in the folder); unlisted armL, torso keep member places 0, 1.
    assertEquals(List.of("armL", "torso", "armR", "prop", "head"), order(sk).subList(0, 5));
    // Fewer than 2 slots of the folder in the draw order: nothing changes.
    Animations.applyFolderOrder(sk, new String[] {armL, "nope"}, new String[] {armL});
    assertEquals(List.of("armL", "torso", "armR", "prop", "head"), order(sk).subList(0, 5));
  }

  // ---------------- Bounding circles ----------------

  // Root bone scaled 2: slot "c" has a circle at (10, 0) r 5 -> world (20, 0) r 10; slot "p" a square -> [40, 50] x [-5, 5];
  // slot "q" a circle with radius 0 (skipped). A second doc has only the square.
  private static String circlesDoc(boolean withCircle) {
    String bone = "{\"id\":\"b\",\"name\":\"root\",\"parent\":null,\"scaleX\":2,\"scaleY\":2}";
    String square = "\"p\":{\"sq\":{\"type\":\"boundingBox\",\"name\":\"sq\",\"vertices\":[20,-2.5,25,-2.5,25,2.5,20,2.5]}}";
    String circle = "\"c\":{\"ball\":{\"type\":\"boundingBox\",\"name\":\"ball\",\"vertices\":[0,0,1,0,1,1],\"circle\":{\"x\":10,\"y\":0,\"radius\":5}}},"
        + "\"q\":{\"dot\":{\"type\":\"boundingBox\",\"name\":\"dot\",\"vertices\":[],\"circle\":{\"x\":0,\"y\":0,\"radius\":0}}},";
    String slots = withCircle
        ? "{\"id\":\"c\",\"name\":\"c\",\"bone\":\"b\",\"attachment\":\"ball\"},{\"id\":\"q\",\"name\":\"q\",\"bone\":\"b\",\"attachment\":\"dot\"},{\"id\":\"p\",\"name\":\"p\",\"bone\":\"b\",\"attachment\":\"sq\"}"
        : "{\"id\":\"p\",\"name\":\"p\",\"bone\":\"b\",\"attachment\":\"sq\"}";
    return "{\"format\":\"openbone\",\"version\":2,\"requires\":[\"boundingCircles\"],\"name\":\"c\",\"skeleton\":{\"bones\":[" + bone + "],\"slots\":[" + slots
        + "],\"skins\":[{\"id\":\"default\",\"name\":\"default\",\"attachments\":{" + (withCircle ? circle : "") + square + "}}]},\"animations\":[],\"stateMachines\":[]}";
  }

  private static Skeleton posed(String json, double x) {
    Skeleton sk = new Skeleton(DocumentLoader.fromJson(json));
    sk.x = x;
    sk.setToSetupPose();
    sk.updateWorldTransform();
    return sk;
  }

  @Test
  void circleBoxesAnswerPointSegmentAndOverlapQueries() {
    Skeleton sk = posed(circlesDoc(true), 0);
    Slot c = sk.findSlot("c");
    assertArrayEquals(new double[] {20, 0, 10}, sk.boundingCircle(c, (com.openbone.runtime.data.BoundingBoxAttachment) sk.getAttachment(c)), 1e-9);
    SkeletonBounds b = sk.boundingBoxes();
    assertEquals(2, b.boxes().size());
    SkeletonBounds.Box ball = b.boxes().get(0), sq = b.boxes().get(1);
    assertEquals(0, ball.vertices.length);
    assertArrayEquals(new double[] {20, 0, 10}, ball.circle, 1e-9);
    assertNull(sq.circle);
    assertArrayEquals(new double[] {10, -10, 50, 10}, new double[] {b.minX, b.minY, b.maxX, b.maxY}, 1e-6);
    // Points: inside the circle, just inside its edge, in its AABB corner but outside, in the square.
    assertEquals(ball, b.containsPoint(25, 0));
    assertEquals(ball, b.containsPoint(29, 0));
    assertNull(b.containsPoint(29, 9));
    assertEquals(sq, b.containsPoint(45, 0));
    // Segments: one passing within the radius, one inside its AABB passing 10.6 away, one through both.
    assertEquals(ball, b.intersectsSegment(0, 9, 40, 9));
    assertNull(b.intersectsSegment(25, 10, 35, 0));
    assertEquals(List.of(ball, sq), b.intersectsSegmentAll(0, 0, 60, 0));
    // Circle - circle: the other skeleton 15 to the right, circles 15 apart (radii 10 + 10).
    SkeletonBounds near = posed(circlesDoc(true), 15).boundingBoxes();
    SkeletonBounds.Pair p = b.intersectsBounds(near);
    assertEquals(ball, p.mine);
    assertEquals(near.boxes().get(0), p.theirs);
    // My square against their circle (centre inside the square): pair [1, 0] when the circles miss (25 apart).
    SkeletonBounds far = posed(circlesDoc(true), 25).boundingBoxes();
    p = b.intersectsBounds(far);
    assertEquals(sq, p.mine);
    assertEquals(far.boxes().get(0), p.theirs);
    // My circle against a square whose edge is 5 away (centre outside): overlap; a square whose nearest corner is
    // 10.8 away while the AABBs overlap: none.
    SkeletonBounds edge = posed(circlesDoc(false), -15).boundingBoxes();
    p = b.intersectsBounds(edge);
    assertNotNull(p);
    assertEquals(ball, p.mine);
    Skeleton cornerSk = new Skeleton(DocumentLoader.fromJson(circlesDoc(false)));
    cornerSk.x = -14;
    cornerSk.y = 14;
    cornerSk.setToSetupPose();
    cornerSk.updateWorldTransform();
    assertNull(b.intersectsBounds(cornerSk.boundingBoxes()));
  }

  @Test
  void segmentDistanceIsToTheClosedSegment() {
    assertEquals(4, SkeletonBounds.segmentDistanceSq(0, 2, -1, 0, 1, 0), 1e-12);
    assertEquals(2, SkeletonBounds.segmentDistanceSq(0, 1, 1, 0, 3, 0), 1e-12);
    assertEquals(25, SkeletonBounds.segmentDistanceSq(3, 4, 0, 0, 0, 0), 1e-12);
  }

  @Test
  void listenersHitTestBoundingCirclesExactly() {
    Skeleton sk = posed(circlesDoc(true), 0);
    Slot c = sk.findSlot("c");
    assertTrue(sk.hitTest(c, 29.5, 0));
    assertTrue(sk.hitTest(c, 20, -9.9));
    assertFalse(sk.hitTest(c, 27.5, 7.5));
    assertFalse(sk.hitTest(c, 31, 0));
    double[] outline = sk.hitPolygon(c);
    assertEquals(64, outline.length);
    assertEquals(30, outline[0], 1e-5);
    assertEquals(0, outline[1], 1e-5);
    assertEquals(20, outline[16], 1e-5);
    assertEquals(10, outline[17], 1e-5);
  }

  @Test
  void circleFixtureBoxes() throws Exception {
    Skeleton sk = new Skeleton(fixture("foldersAndCircles"));
    sk.setToSetupPose();
    sk.updateWorldTransform();
    SkeletonBounds b = sk.boundingBoxes();
    List<String> kinds = new ArrayList<>();
    for (SkeletonBounds.Box x : b.boxes()) kinds.add(x.slot.name() + (x.circle != null ? ":circle" : ":polygon"));
    assertEquals(List.of("headHit:circle", "ballHit:circle", "fistHit:circle", "torsoHit:polygon"), kinds);
  }

  // ---------------- Nested skeletons ----------------

  private static Bone bone(Skeleton sk, String name) {
    return sk.findBone(name);
  }

  private static boolean drawsSlot(Skeleton sk, String name) {
    for (DrawItem d : sk.drawList()) if (d.slot.name().equals(name)) return true;
    return false;
  }

  @Test
  void nestedSkeletonsShowWhileTheirHostSlotHasAnAttachment() throws Exception {
    OpenBoneDocument doc = fixture("nested");
    assertEquals(4, doc.skeleton.nested.size());
    assertEquals(1.5, doc.skeleton.nested.get(0).speed);
    assertFalse(doc.skeleton.nested.get(2).loop);
    Skeleton sk = new Skeleton(doc);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    assertTrue(bone(sk, "flag/pole").active);
    assertTrue(drawsSlot(sk, "flag/pole"));
    // "drop" clears the hand: the flag and the star inside it hide, the banner stays.
    sk.setToSetupPose();
    Animations.apply(sk, doc.findAnimation("drop"), 0, 1);
    sk.updateWorldTransform();
    assertFalse(bone(sk, "flag/pole").active);
    assertFalse(bone(sk, "flag/star/spin").active);
    assertTrue(bone(sk, "flag/pole").skinActive);
    assertFalse(drawsSlot(sk, "flag/pole"));
    assertFalse(drawsSlot(sk, "flag/star/star"));
    assertTrue(drawsSlot(sk, "banner/pole"));
    // Back again next frame.
    sk.setToSetupPose();
    sk.updateWorldTransform();
    assertTrue(bone(sk, "flag/star/spin").active);
  }

  @Test
  void nestedClocksAdvanceBySpeedAndPlayTheirAnimation() throws Exception {
    OpenBoneDocument doc = fixture("nested");
    Skeleton sk = new Skeleton(doc);
    assertEquals(0.2, sk.getNestedTime("flag"), 1e-12);
    assertEquals(0.2, sk.getNestedTime("nested_k1pk694"), 1e-12);
    sk.update(1);
    sk.update(0);
    sk.update(-1);
    assertEquals(1.7, sk.getNestedTime("flag"), 1e-12);
    assertEquals(0.5, sk.getNestedTime("flag/star"), 1e-12);
    sk.setNestedTime("banner", 0.3);
    assertEquals(0.3, sk.getNestedTime("banner"), 1e-12);
    // rest keys flag/tip x = 40.
    sk.setNestedAnimation("flag", "rest");
    assertEquals(0, sk.getNestedTime("flag"));
    sk.setToSetupPose();
    sk.updateWorldTransform();
    assertEquals(40, bone(sk, "flag/tip").x, 1e-9);
    // Full name, id, keep the clock.
    sk.setNestedTime("flag", 0.6);
    sk.setNestedAnimation("flag", "flag/wave", false);
    assertEquals(0.6, sk.getNestedTime("flag"), 1e-12);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    assertEquals(60, bone(sk, "flag/tip").y, 1e-9);
    sk.setNestedAnimation("flag", "anim_k5osd92");
    // null holds the setup pose.
    sk.setNestedAnimation("flag", null);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    assertEquals(doc.skeleton.bones.get(9).x, bone(sk, "flag/tip").x, 1e-9);
    assertEquals(doc.skeleton.bones.get(9).y, bone(sk, "flag/tip").y, 1e-9);

    IllegalArgumentException e = assertThrows(IllegalArgumentException.class, () -> sk.setNestedAnimation("flag", "march"));
    assertEquals("\"march\" is not an animation of the nested skeleton \"flag\"", e.getMessage());
    e = assertThrows(IllegalArgumentException.class, () -> sk.getNestedTime("nope"));
    assertEquals("Nested skeleton \"nope\" not found. Nested skeletons: flag, flag/star, banner, banner/star", e.getMessage());
  }

  @Test
  @SuppressWarnings("unchecked")
  void nestedClocksAndAnimationsSurviveSaveAndRestore() throws Exception {
    OpenBoneDocument doc = fixture("nested");
    Skeleton sk = new Skeleton(doc);
    sk.setNestedAnimation("flag", "rest");
    sk.update(0.3);
    Map<String, Object> st = sk.saveState();
    List<Object> nested = (List<Object>) st.get("nested");
    assertEquals(4, nested.size());
    assertEquals(0.45, (Double) ((Map<String, Object>) nested.get(0)).get("time"), 1e-12);
    assertEquals("anim_k5osd92", ((Map<String, Object>) nested.get(0)).get("animation"));
    assertEquals("anim_gk12ba6", ((Map<String, Object>) nested.get(2)).get("animation"));
    assertEquals(0.3, (Double) ((Map<String, Object>) nested.get(2)).get("time"), 1e-12);

    Skeleton copy = new Skeleton(doc);
    copy.restoreState(st);
    assertEquals(0.45, copy.getNestedTime("flag"), 1e-12);
    assertEquals(0.15, copy.getNestedTime("flag/star"), 1e-12);
    // Only the changed animation is an override.
    assertEquals(Map.of(0, "anim_k5osd92"), copy.nestedAnimations);
    copy.setToSetupPose();
    copy.updateWorldTransform();
    assertEquals(40, bone(copy, "flag/tip").x, 1e-9);

    // A document without nested skeletons writes no "nested".
    assertFalse(new Skeleton(fixture("foldersAndCircles")).saveState().containsKey("nested"));
  }

  // ---------------- Version check ----------------

  private static String versioned(String version, String requires) {
    return "{\"format\":\"openbone\",\"version\":" + version + (requires != null ? ",\"requires\":" + requires : "")
        + ",\"name\":\"v\",\"skeleton\":{\"bones\":[],\"slots\":[],\"skins\":[]},\"animations\":[],\"stateMachines\":[]}";
  }

  @Test
  void rejectsNewerVersionsAndUnknownRequiredFeatures() {
    IllegalArgumentException e = assertThrows(IllegalArgumentException.class, () -> DocumentLoader.fromJson(versioned("3", null)));
    assertEquals("This OpenBone runtime is too old for this file (format version 3; it reads up to 2). Update the OpenBone runtime.", e.getMessage());
    e = assertThrows(IllegalArgumentException.class, () -> DocumentLoader.fromJson(versioned("2", "[\"nestedSkeletons\",\"teleport\",5,null,\"warp\"]")));
    assertEquals("This OpenBone runtime is too old for this file: it uses teleport, warp. Update the OpenBone runtime.", e.getMessage());
    OpenBoneDocument ok = DocumentLoader.fromJson(versioned("2", "[\"inverseClipping\",\"vertexColors\",\"skinKeys\",\"attachmentFades\",\"drawOrderFolders\",\"boundingCircles\",\"nestedSkeletons\",\"skinSets\",\"outlines\",\"delayedTimelines\",\"stretchInherit\",\"influenceDeforms\",7]"));
    assertEquals(2, ok.version);
    assertEquals(Requirements.KNOWN_FEATURES, ok.requires);
    assertEquals(1, DocumentLoader.fromJson(versioned("1", null)).version);
  }

  @Test
  void binaryDocumentsAreCheckedToo() {
    // OBNB, container version 1, strings [format, openbone, version, requires, warp], then
    // {format: "openbone", version: 2, requires: ["warp"]}.
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    out.writeBytes("OBNB".getBytes(StandardCharsets.US_ASCII));
    out.write(1);
    String[] strings = {"format", "openbone", "version", "requires", "warp"};
    out.write(strings.length);
    for (String s : strings) {
      out.write(s.length());
      out.writeBytes(s.getBytes(StandardCharsets.UTF_8));
    }
    out.writeBytes(new byte[] {9, 3, 0, 7, 1, 2, 3, 2, 3, 8, 1, 7, 4});
    IllegalArgumentException e = assertThrows(IllegalArgumentException.class, () -> DocumentLoader.load(out.toByteArray()));
    assertEquals("This OpenBone runtime is too old for this file: it uses warp. Update the OpenBone runtime.", e.getMessage());
  }
}
