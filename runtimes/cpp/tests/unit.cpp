// Small unit checks for the JS-semantics helpers the reference depends on.
// SPDX-License-Identifier: MIT
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>

#include "internal.hpp"
#include "nlohmann/json.hpp"
#include "openbone.h"

using namespace openbone;

static int failures = 0;
static void expect(const std::string& got, const std::string& want, const char* what) {
  if (got != want) {
    std::printf("FAIL %s: got \"%s\", want \"%s\"\n", what, got.c_str(), want.c_str());
    failures++;
  }
}

// ---------- Playback state (spec §13) and atlas per skin ----------

#ifndef OPENBONE_REPO_ROOT
#define OPENBONE_REPO_ROOT "../.."
#endif

/** Every bone's world matrix and every draw item's vertices and colour: equal means the same frame. */
static std::vector<double> frame(const Instance& inst) {
  std::vector<double> out;
  for (const auto& b : inst.skeleton->bones) out.insert(out.end(), {b->world.a, b->world.b, b->world.c, b->world.d, b->world.x, b->world.y});
  for (const auto& it : inst.drawList().items) {
    out.push_back(double(it.vertices.size()));
    out.insert(out.end(), it.vertices.begin(), it.vertices.end());
    out.insert(out.end(), it.color.begin(), it.color.end());
  }
  return out;
}

static void playbackState() {
  const std::string root = OPENBONE_REPO_ROOT;
  struct Case { const char* doc; const char* sm; };
  for (const Case& c : {Case{"conformance/fixtures/dynamics.obone", nullptr}, Case{"examples/windswept.obone", "scene"}}) {
    auto doc = loadFile(root + "/" + c.doc);
    const std::string what = c.doc;
    Instance a(doc);
    if (c.sm) a.useStateMachine(c.sm);
    else a.play(doc->animations[0].name);
    a.skeleton->x = 12.5;
    a.advance(0);
    for (int i = 0; i < 40; i++) a.advance(1.0 / 60);
    const std::string saved = a.saveState();
    Instance b(doc);
    b.restoreState(saved);
    if (frame(b) != frame(a)) {
      std::printf("FAIL %s: restored pose differs\n", what.c_str());
      failures++;
    }
    // JSON round trip: saving the restored instance gives the same snapshot.
    if (nlohmann::json::parse(b.saveState()) != nlohmann::json::parse(saved)) {
      std::printf("FAIL %s: snapshot does not round-trip\n", what.c_str());
      failures++;
    }
    auto c2 = a.clone();
    for (int i = 0; i < 60; i++) {
      a.advance(1.0 / 60);
      b.advance(1.0 / 60);
      c2->advance(1.0 / 60);
      if (frame(b) != frame(a) || frame(*c2) != frame(a)) {
        std::printf("FAIL %s: frame %d after restore differs\n", what.c_str(), i);
        failures++;
        break;
      }
    }
  }
  auto doc = loadFile(root + "/conformance/fixtures/dynamics.obone");
  Instance inst(doc);
  auto bad = [&](const std::string& text, const char* want) {
    try {
      inst.restoreState(text);
      std::printf("FAIL restoreState accepted %s\n", text.c_str());
      failures++;
    } catch (const std::exception& e) {
      if (std::string(e.what()).find(want) == std::string::npos) {
        std::printf("FAIL restoreState error \"%s\", want \"%s\"\n", e.what(), want);
        failures++;
      }
    }
  };
  bad(R"({"format":"openbone-playback","version":2,"skeleton":{}})", "needs a newer runtime");
  bad(R"({"format":"something","version":1,"skeleton":{}})", "Not an OpenBone playback state");
  bad("not json", "Not an OpenBone playback state");

  // Atlas per skin: shared pages plus the pages of the skins asked for (by name or id), in file order.
  auto atlas = loadJson(R"({"format":"openbone","version":1,"name":"a","width":10,"height":10,"images":[],
    "skeleton":{"bones":[],"slots":[],"skins":[{"id":"sk_d","name":"default","attachments":{}},{"id":"sk_r","name":"red","attachments":{}},{"id":"sk_b","name":"blue","attachments":{}}]},
    "animations":[],"stateMachines":[],
    "atlas":{"perSkin":true,"pages":[{"id":"p0","name":"atlas 1","src":"a.png","width":8,"height":8},{"id":"p1","name":"atlas 2","src":"b.png","width":8,"height":8,"skin":"sk_r"},
      {"id":"p2","name":"atlas 3","src":"c.png","width":8,"height":8,"skin":"sk_b"}],"regions":[]}})");
  auto ids = [&](const std::vector<std::optional<std::string>>& skins) {
    std::string out;
    for (const AtlasPage* p : atlas->atlasPagesForSkins(skins)) out += p->id + (p->skin ? "(" + *p->skin + ")" : "") + ",";
    return out;
  };
  expect(atlas->atlas->perSkin ? "1" : "0", "1", "atlas perSkin");
  expect(ids({}), "p0,", "pages for no skin");
  expect(ids({std::nullopt, std::string("nope")}), "p0,", "pages for null / unknown skins");
  expect(ids({std::string("blue")}), "p0,p2(sk_b),", "pages for blue (by name)");
  expect(ids({std::string("sk_b"), std::string("red")}), "p0,p1(sk_r),p2(sk_b),", "pages for both, file order");

  // The same through the C API: save, restore, clone, atlas pages for skins.
  ob_document* cd = ob_document_load_file((root + "/conformance/fixtures/dynamics.obone").c_str());
  ob_instance* ca = ob_instance_create(cd, 0);
  ob_instance_play(ca, doc->animations[0].name.c_str(), 1, 0);
  for (int i = 0; i < 30; i++) ob_instance_advance(ca, 1.0 / 60);
  const std::string snap = ob_instance_save_state(ca);
  ob_instance* cb = ob_instance_create(cd, 0);
  if (ob_instance_restore_state(cb, snap.c_str()) != 1 || ob_instance_save_state(cb) != snap) {
    std::printf("FAIL C API restore: %s\n", ob_last_error());
    failures++;
  }
  ob_instance* cc = ob_instance_clone(ca);
  ob_instance_advance(ca, 1.0 / 60);
  ob_instance_advance(cc, 1.0 / 60);
  if (!cc || std::string(ob_instance_save_state(ca)) != ob_instance_save_state(cc)) {
    std::printf("FAIL C API clone\n");
    failures++;
  }
  if (ob_instance_restore_state(cb, R"({"format":"openbone-playback","version":2,"skeleton":{}})") != 0 ||
      std::string(ob_last_error()).find("newer runtime") == std::string::npos) {
    std::printf("FAIL C API version 2: %s\n", ob_last_error());
    failures++;
  }
  ob_instance_free(cc);
  ob_instance_free(cb);
  ob_instance_free(ca);
  ob_document_free(cd);
  const std::string atlasText = R"({"format":"openbone","version":1,"name":"a","width":10,"height":10,"images":[],"skeleton":{"bones":[],"slots":[],"skins":[{"id":"sk_d","name":"default","attachments":{}},{"id":"sk_r","name":"red","attachments":{}}]},"animations":[],"stateMachines":[],"atlas":{"pages":[{"id":"p0","name":"1","src":"a.png","width":8,"height":8},{"id":"p1","name":"2","src":"b.png","width":8,"height":8,"skin":"sk_r"}],"regions":[]}})";
  ob_document* ad = ob_document_load_memory(atlasText.data(), atlasText.size());
  const char* none[] = {nullptr};
  const char* red[] = {"red"};
  int idx[4] = {-1, -1, -1, -1};
  const int n0 = ob_document_atlas_pages_for_skins(ad, none, 1, idx, 4);
  const int n1 = ob_document_atlas_pages_for_skins(ad, red, 1, idx, 4);
  const char* skin1 = ob_document_atlas_page_skin(ad, 1);
  if (n0 != 1 || n1 != 2 || idx[0] != 0 || idx[1] != 1 || ob_document_atlas_page_skin(ad, 0) || !skin1 || std::string(skin1) != "sk_r") {
    std::printf("FAIL C API atlas pages for skins: %d %d\n", n0, n1);
    failures++;
  }
  ob_document_free(ad);
}

/** Pose both documents through every animation and state machine; they must agree exactly. */
static int compareDocs(const std::string& a, const std::string& b) {
  auto da = loadFile(a), db = loadFile(b);
  int bad = 0;
  auto check = [&](Instance& x, Instance& y, const std::string& what) {
    for (size_t i = 0; i < x.skeleton->bones.size(); i++) {
      const Affine &p = x.skeleton->bones[i]->world, &q = y.skeleton->bones[i]->world;
      if (p.a != q.a || p.b != q.b || p.c != q.c || p.d != q.d || p.x != q.x || p.y != q.y) bad++;
    }
    DrawList l1 = x.drawList(), l2 = y.drawList();
    if (l1.items.size() != l2.items.size()) bad++;
    else
      for (size_t i = 0; i < l1.items.size(); i++)
        if (l1.items[i].vertices != l2.items[i].vertices || l1.items[i].uvs != l2.items[i].uvs || l1.items[i].indices != l2.items[i].indices) bad++;
    if (bad) std::printf("FAIL %s: %s differs\n", a.c_str(), what.c_str());
  };
  for (const auto& anim : da->animations) {
    Instance x(da), y(db);
    x.play(anim.name);
    y.play(anim.name);
    for (int i = 0; i < 90; i++) {
      x.advance(1.0 / 60);
      y.advance(1.0 / 60);
    }
    check(x, y, "animation " + anim.name);
  }
  for (const auto& sm : da->stateMachines) {
    Instance x(da), y(db);
    x.useStateMachine(sm.name);
    y.useStateMachine(sm.name);
    for (int i = 0; i < 90; i++) {
      x.advance(1.0 / 60);
      y.advance(1.0 / 60);
    }
    check(x, y, "state machine " + sm.name);
  }
  return bad;
}


// Three poses of one bone (x = -100, 0, +100, rotation 0/90/180; "a" also keys only-a's y = 50), and a state machine
// "sm" whose number input "to" jumps between them with 1 s transitions eased by EASE (packages/runtime/test/mix-chain.test.ts).
static const char* POSES = R"OBONE({"format":"openbone","version":1,"name":"poses","width":800,"height":600,"originX":400,"originY":450,"background":null,"fps":30,"images":[],"skeleton":{"bones":[{"id":"bone_cqsqj01","name":"root","parent":null,"length":0,"x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"shearX":0,"shearY":0,"inherit":"normal"},{"id":"bone_ie6ff02","name":"b","parent":"bone_cqsqj01","length":50,"x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"shearX":0,"shearY":0,"inherit":"normal"},{"id":"bone_1llb503","name":"only-a","parent":"bone_cqsqj01","length":50,"x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"shearX":0,"shearY":0,"inherit":"normal"}],"slots":[],"skins":[{"id":"skin_default","name":"default","attachments":{}}],"ik":[],"transform":[],"path":[],"physics":[]},"events":[],"animations":[{"id":"anim_jbde804","name":"a","duration":1,"timelines":[{"target":"bone","id":"bone_ie6ff02","property":"x","keys":[{"time":0,"value":-100,"curve":"linear"}]},{"target":"bone","id":"bone_ie6ff02","property":"rotation","keys":[{"time":0,"value":0,"curve":"linear"}]},{"target":"bone","id":"bone_1llb503","property":"y","keys":[{"time":0,"value":50,"curve":"linear"}]}],"events":[]},{"id":"anim_040j605","name":"b","duration":1,"timelines":[{"target":"bone","id":"bone_ie6ff02","property":"x","keys":[{"time":0,"value":0,"curve":"linear"}]},{"target":"bone","id":"bone_ie6ff02","property":"rotation","keys":[{"time":0,"value":90,"curve":"linear"}]}],"events":[]},{"id":"anim_9sgkc06","name":"c","duration":1,"timelines":[{"target":"bone","id":"bone_ie6ff02","property":"x","keys":[{"time":0,"value":100,"curve":"linear"}]},{"target":"bone","id":"bone_ie6ff02","property":"rotation","keys":[{"time":0,"value":180,"curve":"linear"}]}],"events":[]}],"stateMachines":[{"id":"sm_ugkpm07","name":"sm","inputs":[{"id":"in_zcbmo08","name":"to","type":"number","default":0}],"bindings":[],"layers":[{"id":"sm_ugkpm07_layer1","name":"Layer 1","entry":"st_7bcny09","states":[{"id":"st_7bcny09","name":"a","type":"animation","animation":"anim_jbde804","loop":true,"speed":1,"x":160,"y":80},{"id":"st_upqjp0a","name":"b","type":"animation","animation":"anim_040j605","loop":true,"speed":1,"x":340,"y":80},{"id":"st_fmear0b","name":"c","type":"animation","animation":"anim_9sgkc06","loop":true,"speed":1,"x":520,"y":80}],"transitions":[{"id":"tr_it4xt0c","from":"@any","to":"st_7bcny09","conditions":[{"input":"in_zcbmo08","op":"==","value":0}],"duration":1,"curve":[0.42,0,0.58,1],"exitTime":null},{"id":"tr_ospby0d","from":"@any","to":"st_upqjp0a","conditions":[{"input":"in_zcbmo08","op":"==","value":1}],"duration":1,"curve":[0.42,0,0.58,1],"exitTime":null},{"id":"tr_j3wnv0e","from":"@any","to":"st_fmear0b","conditions":[{"input":"in_zcbmo08","op":"==","value":2}],"duration":1,"curve":[0.42,0,0.58,1],"exitTime":null}]}],"listeners":[],"scripts":[]}],"scripts":[]})OBONE";
static const Curve EASE = [] {
  Curve c;
  c.kind = Curve::Kind::Bezier;
  c.x1 = 0.42, c.y1 = 0, c.x2 = 0.58, c.y2 = 1;
  return c;
}();

static std::shared_ptr<const Document> poses(bool eased) {
  std::string text = POSES;
  const std::string key = "\"curve\":[0.42,0,0.58,1],";
  if (!eased)
    for (size_t at; (at = text.find(key)) != std::string::npos;) text.erase(at, key.size());
  return loadJson(text);
}

static double boneProp(Skeleton& sk, const char* name, BoneProp p) {
  for (auto& b : sk.bones)
    if (b->data->name == name) return b->get(p);
  return NAN;
}

static void near(double got, double want, const char* what, double eps = 1e-6) {
  if (!(std::fabs(got - want) <= eps)) {
    std::printf("FAIL %s: got %.9g, want %.9g\n", what, got, want);
    failures++;
  }
}

/** Cross-fade chains and eased cross-fades (mirrors packages/runtime/test/mix-chain.test.ts). */
static void mixChains() {
  {
    // AnimationState: a -> b interrupted half-way by c doesn't jump.
    Skeleton sk(poses(false));
    AnimationState st(sk);
    auto pose = [&](BoneProp p, const char* bone) {
      sk.setToSetupPose();
      st.apply();
      return boneProp(sk, bone, p);
    };
    st.setAnimation(0, "a", true, 0.0);
    st.update(0.1);
    st.setAnimation(0, "b", true, 1.0);
    st.update(0.5);
    const double bx = pose(BoneProp::X, "b"), by = pose(BoneProp::Y, "only-a");
    near(bx, -50, "chain: a->b half-way x");
    near(by, 25, "chain: a->b half-way only-a y");
    st.setAnimation(0, "c", true, 1.0);
    near(pose(BoneProp::X, "b"), bx, "chain: interrupting doesn't move x");
    near(pose(BoneProp::Y, "only-a"), by, "chain: interrupting doesn't move y");
    st.update(0.25);
    near(pose(BoneProp::X, "b"), 6.25, "chain: c at 0.25 over a->b at 0.75");
    near(pose(BoneProp::Y, "only-a"), 9.375, "chain: only-a's share");
    st.update(1);
    near(pose(BoneProp::X, "b"), 100, "chain: c's fade over");
    near(pose(BoneProp::Y, "only-a"), 0, "chain: only-a back to setup");
    if (st.tracks[0]->mixingFrom) {
      std::printf("FAIL chain: not released after the fade\n");
      failures++;
    }
  }
  {
    // An uninterrupted fade is the plain cross-fade it always was.
    Skeleton sk(poses(false));
    AnimationState st(sk);
    st.setAnimation(0, "a", true, 0.0);
    st.update(0.1);
    st.setAnimation(0, "c", true, 1.0);
    st.update(0.3);
    sk.setToSetupPose();
    st.apply();
    near(boneProp(sk, "b", BoneProp::X), -100 + 200 * 0.3, "plain fade x");
    near(boneProp(sk, "b", BoneProp::Rotation), 180 * 0.3, "plain fade rotation");
  }
  {
    // A state machine interrupted mid-fade moves smoothly.
    Instance inst(poses(false));
    StateMachineInstance& sm = inst.useStateMachine("sm");
    const double dt = 1.0 / 120;
    inst.advance(dt);
    sm.setInput("to", Value::number(1));
    for (int i = 0; i < 60; i++) inst.advance(dt);
    sm.setInput("to", Value::number(2));
    double prev = boneProp(*inst.skeleton, "b", BoneProp::X), maxJump = 0;
    for (int i = 0; i < 180; i++) {
      inst.advance(dt);
      const double x = boneProp(*inst.skeleton, "b", BoneProp::X);
      maxJump = std::max(maxJump, std::fabs(x - prev));
      prev = x;
    }
    if (!(maxJump < 2.5)) {
      std::printf("FAIL state machine chain: jump of %g\n", maxJump);
      failures++;
    }
    near(prev, 100, "state machine chain settles on c");
  }
  {
    // AnimationState: the fade weight follows the curve.
    Skeleton sk(poses(false));
    AnimationState st(sk);
    st.setAnimation(0, "a", true, 0.0);
    st.update(0.1);
    auto e = st.setAnimation(0, "c", true, 1.0, EASE);
    if (e->mixCurve.kind != Curve::Kind::Bezier || e->mixCurve.x1 != 0.42) {
      std::printf("FAIL eased: mixCurve not kept\n");
      failures++;
    }
    st.update(0.25);
    sk.setToSetupPose();
    st.apply();
    near(boneProp(sk, "b", BoneProp::X), -100 + 200 * evalCurve(EASE, 0.25), "eased AnimationState fade");
  }
  {
    // A transition's curve eases the state machine's fade.
    Instance inst(poses(true));
    StateMachineInstance& sm = inst.useStateMachine("sm");
    inst.advance(0);
    sm.setInput("to", Value::number(2));
    inst.advance(0);
    inst.advance(0.25);
    near(boneProp(*inst.skeleton, "b", BoneProp::X), -100 + 200 * evalCurve(EASE, 0.25), "eased transition");
  }
  {
    // An overshooting curve is clamped to the two poses.
    Skeleton sk(poses(false));
    AnimationState st(sk);
    st.setAnimation(0, "a", true, 0.0);
    st.update(0.1);
    Curve backOut;
    backOut.kind = Curve::Kind::Bezier;
    backOut.x1 = 0.34, backOut.y1 = 1.56, backOut.x2 = 0.64, backOut.y2 = 1;
    st.setAnimation(0, "c", true, 1.0, backOut);
    st.update(0.6);
    sk.setToSetupPose();
    st.apply();
    if (boneProp(sk, "b", BoneProp::X) > 100 + 1e-9) {
      std::printf("FAIL overshooting curve not clamped\n");
      failures++;
    }
  }
}

/** Mesh vertex colours: parsed per vertex and multiplied by the slot x attachment tint; a wrong count is ignored. */
static const char* VERTEX_COLORS = R"OBONE({"format":"openbone","version":1,"name":"vc","width":100,"height":100,"originX":0,"originY":0,"background":null,"fps":30,"images":[{"id":"img","name":"img","src":"","width":10,"height":10}],"skeleton":{"bones":[{"id":"b","name":"root","parent":null,"length":0,"x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"shearX":0,"shearY":0,"inherit":"normal"}],"slots":[{"id":"s1","name":"a","bone":"b","color":"#ff8040","attachment":"m","blend":"normal"},{"id":"s2","name":"b","bone":"b","color":"#ffffff","attachment":"m","blend":"normal"}],"skins":[{"id":"skin_default","name":"default","attachments":{"s1":{"m":{"type":"mesh","name":"m","image":"img","vertices":[0,0,10,0,0,10],"uvs":[0,0,1,0,0,1],"triangles":[0,1,2],"hull":3,"color":"#ffffff80","colors":["#f00","#00ff0080","#0000ffff"]}},"s2":{"m":{"type":"mesh","name":"m","image":"img","vertices":[0,0,10,0,0,10],"uvs":[0,0,1,0,0,1],"triangles":[0,1,2],"hull":3,"color":"#ffffff","colors":["#f00","#0f0"]}}}}],"ik":[],"transform":[],"path":[],"physics":[]},"events":[],"animations":[],"stateMachines":[],"scripts":[]})OBONE";

static void vertexColors() {
  Skeleton sk(loadJson(VERTEX_COLORS));
  sk.updateWorldTransform();
  const DrawList dl = sk.drawList();
  if (dl.items.size() != 2) {
    std::printf("FAIL vertex colours: %zu items\n", dl.items.size());
    failures++;
    return;
  }
  const DrawItem& a = dl.items[0];
  const double h = 128.0 / 255, q = 64.0 / 255;
  // Tint = slot #ff8040 x attachment #ffffff80; `color` stays the tint.
  const double tint[4] = {1, h, q, h};
  for (int k = 0; k < 4; k++) near(a.color[k], tint[k], "vertex colours: color");
  const double want[12] = {1, 0, 0, h, 0, h, 0, h * h, 0, 0, q, h};  // #f00, #00ff0080, #0000ffff, each x tint
  if (a.colors.size() != 12) {
    std::printf("FAIL vertex colours: %zu floats\n", a.colors.size());
    failures++;
  } else
    for (int k = 0; k < 12; k++) near(a.colors[k], want[k], "vertex colours: colors", 1e-6);
  // Two colours for three vertices: ignored.
  if (!dl.items[1].colors.empty()) {
    std::printf("FAIL vertex colours: wrong count not ignored\n");
    failures++;
  }
}

/**
 * Skin keys and attachment fades (mirrors packages/runtime/test/skin-keys-fades.test.ts): a head slot with a region in
 * the default skin and another in skin "armor"; an eyes slot (alpha 128/255) with two regions. Animations: "skins" keys
 * armor then null (and has an unknown timeline target), "fade" fades eyes -> shut at 1 over 0.4 s, "first" has a first
 * key with a fade and a fade to nothing, "appear" fades in from nothing at 1 over 0.4 s.
 */
static const char* SKIN_FADES = R"OBONE({"format":"openbone","version":1,"name":"skins","width":800,"height":600,"originX":400,"originY":450,"background":null,"fps":30,"images":[{"id":"img_face","name":"face","src":"data:,","width":20,"height":20},{"id":"img_helmet","name":"helmet","src":"data:,","width":20,"height":20},{"id":"img_eyes","name":"eyes","src":"data:,","width":20,"height":20},{"id":"img_shut","name":"shut","src":"data:,","width":20,"height":20}],"skeleton":{"bones":[{"id":"bone_root","name":"root","parent":null,"length":0,"x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"shearX":0,"shearY":0,"inherit":"normal"},{"id":"bone_head","name":"head","parent":"bone_root","length":40,"x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"shearX":0,"shearY":0,"inherit":"normal"}],"slots":[{"id":"slot_head","name":"head","bone":"bone_head","color":"#ffffff","attachment":"head","blend":"normal"},{"id":"slot_eyes","name":"eyes","bone":"bone_head","color":"#ffffff80","attachment":"eyes","blend":"normal"}],"skins":[{"id":"skin_default","name":"default","attachments":{"slot_head":{"head":{"type":"region","name":"head","image":"img_face","x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"width":20,"height":20,"color":"#ffffff"}},"slot_eyes":{"eyes":{"type":"region","name":"eyes","image":"img_eyes","x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"width":20,"height":20,"color":"#ffffff"},"shut":{"type":"region","name":"shut","image":"img_shut","x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"width":20,"height":20,"color":"#ffffff"}}}},{"id":"skin_armor","name":"armor","attachments":{"slot_head":{"head":{"type":"region","name":"head","image":"img_helmet","x":0,"y":0,"rotation":0,"scaleX":1,"scaleY":1,"width":20,"height":20,"color":"#ffffff"}}}}],"ik":[],"transform":[],"path":[],"physics":[]},"events":[],"animations":[{"id":"anim_skins","name":"skins","duration":2,"timelines":[{"target":"skin","id":"skeleton","property":"skin","keys":[{"time":0.5,"value":"skin_armor","curve":"linear"},{"time":1,"value":null,"curve":"linear"}]},{"target":"future","id":"x","property":"y","keys":[{"time":0,"value":1}]}],"events":[]},{"id":"anim_fade","name":"fade","duration":2,"timelines":[{"target":"slot","id":"slot_eyes","property":"attachment","keys":[{"time":0,"value":"eyes","curve":"linear"},{"time":1,"value":"shut","curve":"linear","fade":0.4}]}],"events":[]},{"id":"anim_first","name":"first","duration":2,"timelines":[{"target":"slot","id":"slot_eyes","property":"attachment","keys":[{"time":0.5,"value":"shut","curve":"linear","fade":0.5},{"time":1.5,"value":null,"curve":"linear","fade":0.2}]}],"events":[]},{"id":"anim_appear","name":"appear","duration":2,"timelines":[{"target":"slot","id":"slot_eyes","property":"attachment","keys":[{"time":0,"value":null,"curve":"linear"},{"time":1,"value":"shut","curve":"linear","fade":0.4}]}],"events":[]}],"stateMachines":[],"scripts":[]})OBONE";

static void skinKeysAndFades() {
  auto doc = loadJson(SKIN_FADES);
  Skeleton sk(doc);
  // Pose at t like a frame does; returns "image:alpha" per item, alphas relative to the eyes slot's own (128/255).
  auto pose = [&](int anim, double t) {
    sk.setToSetupPose();
    applyAnimation(sk, doc->animations[anim], t);
    sk.updateWorldTransform();
    std::string out;
    char buf[64];
    for (const DrawItem& d : sk.drawList().items) {
      if (d.slot->data->name != "eyes") {
        out += d.attachment->image + ";";
        continue;
      }
      std::snprintf(buf, sizeof buf, "%s:%.3f;", d.attachment->image.c_str(), d.color[3] * 255 / 128);
      out += buf;
    }
    return out;
  };
  auto skinId = [&]() { return sk.skin ? sk.skin->id : std::string("none"); };
  // Skin keys: switch at keys, null is the game's skin, and the setup pose puts it back.
  expect(pose(0, 0.7), "img_helmet;img_eyes:1.000;", "skin key: armor");
  expect(skinId(), "skin_armor", "skin key: current skin");
  expect(pose(0, 1.2), "img_face;img_eyes:1.000;", "skin key: null");
  pose(0, 0.7);
  sk.setToSetupPose();
  expect(skinId(), "none", "skin key: setup pose");
  sk.setSkin("armor");
  expect(pose(0, 1.2), "img_helmet;img_eyes:1.000;", "skin key: null is the game's skin");
  sk.setToSetupPose();
  expect(skinId(), "skin_armor", "skin key: setup pose keeps the game's skin");
  sk.setSkin(nullptr);
  // Fades: p = 0.25 old at full and new at 0.5, p = 0.75 the other way round.
  expect(pose(1, 0.9), "img_face;img_eyes:1.000;", "fade: before");
  expect(pose(1, 1.1), "img_face;img_eyes:1.000;img_shut:0.500;", "fade: p=0.25");
  expect(pose(1, 1.3), "img_face;img_eyes:0.500;img_shut:1.000;", "fade: p=0.75");
  expect(pose(1, 1.5), "img_face;img_shut:1.000;", "fade: after");
  near(sk.slots[1]->color[3], 128.0 / 255, "fade: slot colour untouched");
  // A first key with a fade: the slot keeps what it shows before it, fades from it, and fades out to nothing.
  expect(pose(2, 0.2), "img_face;img_eyes:1.000;", "fade: before a first key");
  expect(pose(2, 0.625), "img_face;img_eyes:1.000;img_shut:0.500;", "fade: from the setup attachment");
  expect(pose(2, 1.6), "img_face;img_shut:0.500;", "fade: to nothing (only the old side: 1 - p)");
  expect(pose(2, 1.8), "img_face;", "fade: done");
  // Fading in from nothing: only the new side, at p.
  expect(pose(3, 0.9), "img_face;", "fade in: before");
  expect(pose(3, 1.1), "img_face;img_shut:0.250;", "fade in: p=0.25");
  expect(pose(3, 1.5), "img_face;img_shut:1.000;", "fade in: after");
}


// ---------- Draw order folders, bounding circles, nested skeletons, version check ----------

static void check(bool ok, const std::string& what) {
  if (!ok) {
    std::printf("FAIL %s\n", what.c_str());
    failures++;
  }
}

static std::string firstSlots(const Skeleton& sk, size_t n) {
  std::string out;
  for (size_t i = 0; i < n && i < sk.drawOrder.size(); i++) out += (i ? "," : "") + sk.drawOrder[i]->data->name;
  return out;
}

static void drawOrderFolders() {
  const std::string root = OPENBONE_REPO_ROOT;
  auto doc = loadFile(root + "/conformance/fixtures/foldersAndCircles.obone");
  Skeleton sk(doc);
  sk.setToSetupPose();
  expect(firstSlots(sk, 5), "armL,torso,prop,armR,head", "setup draw order");
  const std::vector<Id> arms = {sk.findSlot("armL")->data->id, sk.findSlot("torso")->data->id, sk.findSlot("prop")->data->id,
                                sk.findSlot("armR")->data->id};
  // Listed slots fill the places of the folder; unlisted ones keep their place within it; foreign / duplicate ids skipped.
  applyFolderOrder(sk, arms, {arms[3], sk.findSlot("head")->data->id, arms[3], arms[0]});
  expect(firstSlots(sk, 5), "armR,torso,prop,armL,head", "folder order");
  // Fewer than two of the folder's slots: nothing changes.
  applyFolderOrder(sk, {arms[0]}, {arms[0]});
  expect(firstSlots(sk, 5), "armR,torso,prop,armL,head", "single-slot folder");
  // The folder applies after the skeleton-wide key of the same animation, among the places its slots hold then.
  Instance inst(doc);
  inst.play("swap");
  inst.advance(0);
  for (int i = 0; i < 90; i++) inst.advance(1.0 / 60);  // t = 1.5: skeleton key [head, armL, torso, prop, armR], folder key 1.25
  expect(firstSlots(*inst.skeleton, 5), "head,armR,prop,torso,armL", "folder after skeleton-wide order");
  Instance only(doc);
  only.play("folderOnly");
  only.advance(0);
  expect(firstSlots(*only.skeleton, 5), "armR,torso,prop,armL,head", "folder-only animation");
}

static void boundingCircles() {
  const std::string root = OPENBONE_REPO_ROOT;
  auto doc = loadFile(root + "/conformance/fixtures/foldersAndCircles.obone");
  Skeleton sk(doc);
  sk.setToSetupPose();
  sk.updateWorldTransform();
  const Slot& head = *sk.findSlot("headHit");
  const Attachment* att = sk.getAttachment(head);
  check(att && att->hasCircle && att->circleRadius == 20, "circle loaded");
  const auto c = sk.boundingCircle(head, *att);
  const Affine& w = head.bone->world;
  double ex, ey;
  applyAffine(w, 15, 0, ex, ey);
  near(c[0], ex, "circle cx");
  near(c[1], ey, "circle cy");
  near(c[2], 20 * std::sqrt(std::fabs(w.a * w.d - w.b * w.c)), "circle radius");
  check(std::fabs(c[2] - 20) > 1, "circle radius scaled by the bone");
  check(sk.hitTest(head, c[0], c[1] + c[2] * 0.99), "hitTest inside circle");
  check(!sk.hitTest(head, c[0] + c[2] * 0.75, c[1] + c[2] * 0.75), "hitTest outside circle (inside its square)");
  check(sk.hitPolygon(head).size() == 64, "circle outline has 32 points");
  const SkeletonBounds b = sk.boundingBoxes();
  int circles = 0;
  for (const auto& box : b.boxes) {
    if (!box.isCircle) continue;
    circles++;
    check(box.vertices.empty(), "circle box has no vertices");
    near(box.minX, box.cx - box.radius, "circle box minX");
  }
  check(circles == 3 && b.boxes.size() == 4, "three circles and a polygon");
  // Queries on hand-made boxes.
  auto circle = [](double x, double y, double r) {
    BoundingBoxPolygon p;
    p.isCircle = true;
    p.cx = x, p.cy = y, p.radius = r;
    p.minX = x - r, p.minY = y - r, p.maxX = x + r, p.maxY = y + r;
    return p;
  };
  auto square = [](double x0, double y0, double x1, double y1) {
    BoundingBoxPolygon p;
    p.vertices = {float(x0), float(y0), float(x1), float(y0), float(x1), float(y1), float(x0), float(y1)};
    p.minX = x0, p.minY = y0, p.maxX = x1, p.maxY = y1;
    return p;
  };
  auto bounds = [](std::vector<BoundingBoxPolygon> boxes) {
    SkeletonBounds s;
    s.minX = s.minY = INFINITY;
    s.maxX = s.maxY = -INFINITY;
    for (const auto& x : boxes) {
      s.minX = std::min(s.minX, x.minX), s.minY = std::min(s.minY, x.minY);
      s.maxX = std::max(s.maxX, x.maxX), s.maxY = std::max(s.maxY, x.maxY);
    }
    s.boxes = std::move(boxes);
    return s;
  };
  const SkeletonBounds one = bounds({circle(0, 0, 1)});
  check(one.containsPoint(0.6, 0.6) == 0 && one.containsPoint(0.8, 0.8) == -1, "circle containsPoint");
  check(one.intersectsSegment(-2, 1, 2, 1) == 0 && one.intersectsSegment(-2, 1.01, 2, 1.01) == -1, "circle segment (tangent / miss)");
  check(one.intersectsSegment(0.2, 0.1, 0.3, 0.2) == 0, "segment inside the circle");
  check(one.intersectsBounds(bounds({circle(2, 0, 1)})).has_value(), "touching circles overlap");
  check(!one.intersectsBounds(bounds({circle(2.01, 0, 1)})).has_value(), "apart circles don't");
  check(one.intersectsBounds(bounds({square(1, -1, 3, 1)})).has_value(), "circle touches a square's edge");
  check(!one.intersectsBounds(bounds({square(0.8, 0.8, 3, 3)})).has_value(), "circle misses a square's corner");
  check(bounds({square(-5, -5, 5, 5)}).intersectsBounds(one).has_value(), "circle inside a square");
  near(segmentDistanceSq(0, 0, 3, -1, 3, 1), 9, "segmentDistanceSq");
  near(segmentDistanceSq(0, 0, 3, 4, 3, 4), 25, "segmentDistanceSq of a point");
}

static void nestedSkeletons() {
  const std::string root = OPENBONE_REPO_ROOT;
  auto doc = loadFile(root + "/conformance/fixtures/nested.obone");
  Instance inst(doc);
  Skeleton& sk = *inst.skeleton;
  auto shownIn = [](const Instance& in, const char* slot) {
    for (const auto& it : in.drawList().items)
      if (it.slot && it.slot->data->name == slot) return true;
    return false;
  };
  auto shown = [&](const char* slot) { return shownIn(inst, slot); };
  // Bones of hidden nested skeletons keep whatever world transform they had: compare active bones and the draw list.
  auto pose = [](const Instance& in) {
    std::vector<double> out;
    for (const auto& b : in.skeleton->bones)
      if (b->active) out.insert(out.end(), {b->world.a, b->world.b, b->world.c, b->world.d, b->world.x, b->world.y});
    for (const auto& it : in.drawList().items) out.insert(out.end(), it.vertices.begin(), it.vertices.end());
    return out;
  };
  near(sk.getNestedTime("flag"), 0.2, "nested clock starts at its offset");
  inst.play("march");
  inst.advance(0);
  check(shown("flag/cloth") && shown("flag/star/star") && shown("banner/cloth"), "nested skeletons shown");
  inst.advance(0.1);
  near(sk.getNestedTime("flag"), 0.2 + 0.1 * 1.5, "nested clock × speed");
  near(sk.getNestedTime("nested_yuziia9"), 0.1, "nested clock by id");
  for (int i = 0; i < 7; i++) inst.advance(0.1);  // t = 0.8: march keys the banner's host slot off
  check(!shown("banner/cloth") && !shown("banner/star/star"), "hidden nested skeleton (and its own nested one)");
  check(!sk.findBone(doc->skeleton.nested[2].bones[0])->active, "hidden nested bones inactive");
  check(shown("flag/cloth"), "other nested skeleton still shown");
  // Setting an animation by short name restarts the clock; restart=false keeps it.
  sk.setNestedAnimation("flag", std::string("rest"));
  check(sk.nestedAnimation("flag") == std::optional<Id>("anim_k5osd92") && sk.getNestedTime("flag") == 0, "setNestedAnimation restarts");
  sk.setNestedTime("flag", 0.4);
  sk.setNestedAnimation("flag", std::string("flag/wave"), false);
  check(sk.nestedAnimation("flag") == std::optional<Id>("anim_762bg91") && sk.getNestedTime("flag") == 0.4, "restart=false keeps the clock");
  sk.setNestedAnimation("banner", std::nullopt);
  check(!sk.nestedAnimation("banner"), "null holds the setup pose");
  std::string err;
  try {
    sk.setNestedAnimation("flag", std::string("march"));
  } catch (const std::exception& e) {
    err = e.what();
  }
  expect(err, "\"march\" is not an animation of the nested skeleton \"flag\"", "setNestedAnimation error");
  err.clear();
  try {
    sk.getNestedTime("nope");
  } catch (const std::exception& e) {
    err = e.what();
  }
  expect(err, "Nested skeleton \"nope\" not found. Nested skeletons: flag, flag/star, banner, banner/star", "unknown nested error");
  // Save / restore keeps the clocks and overrides.
  inst.advance(1.0 / 60);
  const std::string saved = inst.saveState();
  check(nlohmann::json::parse(saved)["skeleton"]["nested"].size() == 4, "playback state has the nested clocks");
  Instance copy(doc);
  copy.restoreState(saved);
  near(copy.skeleton->getNestedTime("flag"), sk.getNestedTime("flag"), "restored nested clock");
  check(copy.skeleton->nestedAnimation("flag") == sk.nestedAnimation("flag") && !copy.skeleton->nestedAnimation("banner"), "restored nested animations");
  check(pose(copy) == pose(inst), "restored nested pose");
  inst.advance(1.0 / 60);
  copy.advance(1.0 / 60);
  check(pose(copy) == pose(inst), "restored nested frame after advancing");
  // The C API.
  {
    ob_document* cdoc = ob_document_load_file((root + "/conformance/fixtures/nested.obone").c_str());
    ob_instance* ci = ob_instance_create(cdoc, 0);
    double t = -1;
    check(ob_instance_get_nested_time(ci, "flag", &t) == 1 && std::fabs(t - 0.2) < 1e-9, "C nested time");
    check(ob_instance_set_nested_animation(ci, "flag", "rest", 1) == 1 && ob_instance_get_nested_time(ci, "flag", &t) == 1 && t == 0, "C set nested animation");
    check(ob_instance_set_nested_time(ci, "banner", 0.5) == 1 && ob_instance_get_nested_time(ci, "banner", &t) == 1 && t == 0.5, "C set nested time");
    check(ob_instance_set_nested_animation(ci, "flag", nullptr, 0) == 1, "C nested setup pose");
    check(ob_instance_set_nested_animation(ci, "flag", "march", 1) == 0, "C nested animation error");
    expect(ob_last_error(), "\"march\" is not an animation of the nested skeleton \"flag\"", "C nested error text");
    ob_instance_free(ci);
    ob_document_free(cdoc);
  }
  // A document without nested skeletons writes no `nested`.
  Instance plain(loadFile(root + "/conformance/fixtures/dynamics.obone"));
  check(!nlohmann::json::parse(plain.saveState())["skeleton"].contains("nested"), "no nested in plain state");
  // Keying the host slot's attachment off hides the flag.
  Instance drop(doc);
  drop.play("drop");
  drop.advance(0);
  check(!shownIn(drop, "flag/cloth") && shownIn(drop, "banner/cloth"), "drop hides the flag");
}

static void versionCheck() {
  auto error = [](const std::string& text) {
    try {
      loadJson(text);
    } catch (const std::exception& e) {
      return std::string(e.what());
    }
    return std::string("(loaded)");
  };
  expect(error(R"({"format":"openbone","version":3})"),
         "This OpenBone runtime is too old for this file (format version 3; it reads up to 2). Update the OpenBone runtime.", "version 3");
  expect(error(R"({"format":"openbone","version":2,"requires":["vertexColors","hologram",7,"warp"]})"),
         "This OpenBone runtime is too old for this file: it uses hologram, warp. Update the OpenBone runtime.", "unknown requires");
  // Binary: the container byte stays 1, the body carries version / requires.
  const std::vector<std::string> strings = {"format", "openbone", "version", "requires", "hologram"};
  std::vector<uint8_t> bin = {'O', 'B', 'N', 'B', 1, uint8_t(strings.size())};
  for (const auto& s : strings) {
    bin.push_back(uint8_t(s.size()));
    bin.insert(bin.end(), s.begin(), s.end());
  }
  bin.insert(bin.end(), {9, 3, 0, 7, 1, 2, 3, 2, 3, 8, 1, 7, 4});
  std::string err;
  try {
    loadBinary(bin.data(), bin.size());
  } catch (const std::exception& e) {
    err = e.what();
  }
  expect(err, "This OpenBone runtime is too old for this file: it uses hologram. Update the OpenBone runtime.", "binary requires");
  check(KNOWN_FEATURES.size() == 12, "known features");
  const std::string root = OPENBONE_REPO_ROOT;
  for (const char* f : {"clipping", "skinsAndFades", "vertexColors", "foldersAndCircles", "nested", "outlines", "signedMixes", "lateKeys"})
    check(loadFile(root + "/conformance/fixtures/" + f + ".obone") != nullptr, std::string("version 2 fixture ") + f);
}

// ---------- Root motion (engine integrations) ----------

static void rootMotion() {
  const std::string root = OPENBONE_REPO_ROOT;
  auto doc = loadFile(root + "/runtimes/cpp/tests/data/root-motion.obone");
  auto near = [](double a, double b) { return std::fabs(a - b) < 1e-6; };
  {
    // A looping walk keys the hip 0 → 100 over 1 s: 10 per 0.1 s step, across the wraps; the hip stays put.
    Instance inst(doc);
    auto rm = std::make_shared<RootMotion>(*inst.skeleton, "hip");
    rm->takeY = false;
    inst.skeleton->rootMotion = rm;
    inst.play("walk");
    double total = 0;
    bool steady = true, held = true;
    for (int i = 0; i < 25; i++) {
      inst.advance(0.1);
      auto [dx, dy] = rm->take();
      steady = steady && near(dx, 10) && dy == 0;
      total += dx;
      const Bone* hip = inst.skeleton->findBone("hip");
      held = held && std::fabs(hip->x) < 1e-9 && hip->y >= 50 - 1e-9 && hip->y <= 55 + 1e-9;
    }
    check(steady, "root motion: 10 per step");
    check(held, "root motion: hip held, y bob kept");
    check(near(total, 250), "root motion: 2.5 loops");
    // Steps not taken add up; a cross-fade to an animation that doesn't key the hip keeps the walk's movement.
    inst.advance(0.3);
    inst.advance(0.3);
    check(near(rm->take().first, 60), "root motion: untaken steps add up");
    inst.animationState->setAnimation(0, "idle", true, 1.0);
    inst.advance(0.1);
    check(near(rm->take().first, 10), "root motion: under a fade");
    // Flipped skeleton: skeleton-space movement goes left.
    inst.skeleton->scaleX = -1;
    inst.advance(0.1);
    check(near(rm->takeInSkeleton(*inst.skeleton).first, -10), "root motion: flip");
  }
  {
    Instance inst(doc);
    auto rm = std::make_shared<RootMotion>(*inst.skeleton, "hip");
    inst.skeleton->rootMotion = rm;
    inst.play("walk");
    inst.advance(0.5);
    auto [dx, dy] = rm->take();
    check(near(dx, 50) && near(dy, 5), "root motion: x and y");
    inst.advance(0.5);
    check(near(rm->take().second, -5), "root motion: y back down");
    check(std::fabs(inst.skeleton->findBone("hip")->y - 50) < 1e-9, "root motion: y held");
    check(RootMotion(*inst.skeleton).bone == inst.skeleton->findBone("root")->data->id, "root motion: default bone");
    bool threw = false;
    try {
      RootMotion(*inst.skeleton, "nope");
    } catch (const std::runtime_error&) {
      threw = true;
    }
    check(threw, "root motion: unknown bone");
    const AnimationData* walk = nullptr;
    for (const auto& a : doc->animations) if (a.name == "walk") walk = &a;
    const Timeline* tl = nullptr;
    for (const auto& t : walk->timelines) if (t.target == TimelineTarget::Bone && t.property == "x") tl = &t;
    check(near(RootMotion::displacement(*walk, *tl, 0.25, 1.75, true), 150), "displacement loop");
    check(near(RootMotion::displacement(*walk, *tl, 0.25, 1.75, false), 75), "displacement once");
  }
  {
    // A delayed track over the walk moves the hip only from its first key (0.6 s); the end of its loop still counts.
    std::ifstream in(root + "/runtimes/cpp/tests/data/root-motion.obone", std::ios::binary);
    std::string json((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    const std::string list = "\"animations\": [";
    json.insert(json.find(list) + list.size(), R"({"id":"late","name":"late","duration":1,"timelines":[{"target":"bone","id":"bone_3cyxh02","property":"x","delayed":true,"keys":[{"time":0.6,"value":0,"curve":"linear"},{"time":1,"value":-40,"curve":"linear"}]}]},)");
    Instance inst(loadJson(json));
    auto rm = std::make_shared<RootMotion>(*inst.skeleton, "hip");
    inst.skeleton->rootMotion = rm;
    inst.play("walk");
    inst.animationState->setAnimation(1, "late", true);
    for (double want : {25.0, 25.0, -15.0, -25.0, 25.0}) {
      inst.advance(0.25);
      check(near(rm->take().first, want), "root motion: delayed timeline");
    }
  }
}

// ---------- CPU clipping for engines without a stencil ----------

static void cpuClipping() {
  // A 10x10 square item (two triangles, uv 0..1, per-vertex colours) and a mask: the left half as two triangles.
  DrawItem it;
  it.vertices = {0, 0, 10, 0, 10, 10, 0, 10};
  it.uvs = {0, 1, 1, 1, 1, 0, 0, 0};
  it.colors = {1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1};
  it.indices = {0, 1, 2, 0, 2, 3};
  it.clip = 0;
  ClipRegion mask;
  mask.polygon = {0, -5, 5, -5, 5, 15, 0, 15};
  mask.indices = {0, 1, 2, 0, 2, 3};
  auto area = [](const DrawItem& d) {
    double a = 0;
    for (size_t t = 0; t + 2 < d.indices.size(); t += 3) {
      const float *p = &d.vertices[d.indices[t] * 2], *q = &d.vertices[d.indices[t + 1] * 2], *r = &d.vertices[d.indices[t + 2] * 2];
      a += std::fabs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
    }
    return a;
  };
  DrawItem in, outside;
  check(clipDrawItem(it, mask, in), "cpu clip: something left");
  check(std::fabs(area(in) - 50) < 1e-4, "cpu clip: half the square");
  check(in.clip == -1 && in.uvs.size() == in.vertices.size() && in.colors.size() == in.vertices.size() * 2, "cpu clip: attributes");
  bool uvOk = true;
  for (size_t i = 0; i < in.vertices.size() / 2; i++) {
    uvOk = uvOk && in.vertices[i * 2] <= 5 + 1e-4 && std::fabs(in.uvs[i * 2] - in.vertices[i * 2] / 10) < 1e-5 &&
           std::fabs(in.uvs[i * 2 + 1] - (1 - in.vertices[i * 2 + 1] / 10)) < 1e-5;
  }
  check(uvOk, "cpu clip: inside the mask, uvs interpolated");
  mask.inverse = true;
  check(clipDrawItem(it, mask, outside), "cpu clip inverse: something left");
  check(std::fabs(area(outside) - 50) < 1e-3, "cpu clip inverse: the other half");
  bool right = true;
  for (size_t i = 0; i < outside.vertices.size() / 2; i++) right = right && outside.vertices[i * 2] >= 5 - 1e-4;
  check(right, "cpu clip inverse: outside the mask");
  // A mask away from the item leaves nothing; inverse leaves all of it.
  mask.inverse = false;
  mask.polygon = {20, 20, 30, 20, 30, 30};
  mask.indices = {0, 1, 2};
  check(!clipDrawItem(it, mask, in), "cpu clip: disjoint");
  mask.inverse = true;
  check(clipDrawItem(it, mask, outside) && std::fabs(area(outside) - 100) < 1e-3, "cpu clip inverse: disjoint keeps all");
}

// ---------- Shape strokes as triangles ----------

static void strokes() {
  auto area = [](const DrawItem& d) {
    double a = 0;
    for (size_t t = 0; t + 2 < d.indices.size(); t += 3) {
      const float *p = &d.vertices[d.indices[t] * 2], *q = &d.vertices[d.indices[t + 1] * 2], *r = &d.vertices[d.indices[t + 2] * 2];
      a += std::fabs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
    }
    return a;
  };
  DrawList list;
  DrawItem it;
  it.vertices = {0, 0, 10, 0, 10, 10, 0, 10};
  it.uvs = {.5f, .25f, .5f, .25f, .5f, .25f, .5f, .25f};
  it.indices = {0, 1, 2, 0, 2, 3};
  it.clip = 2;
  it.hasStroke = true;
  it.strokeColor = {1, 0, 0, .5};
  it.strokeWidth = 2;
  DrawItem plain = it;
  plain.hasStroke = false;
  list.items = {it, plain};
  expandStrokes(list);
  check(list.items.size() == 3 && !list.items[0].hasStroke && !list.items[1].hasStroke, "stroke: one item added after the shape");
  const DrawItem& band = list.items[1];
  // 12x12 outside minus 8x8 inside: mitred corners, nothing covered twice.
  check(std::fabs(area(band) - 80) < 1e-4, "stroke: mitred band");
  check(band.color[0] == 1 && band.color[3] == .5 && band.clip == 2, "stroke: colour and mask");
  check(band.uvs.size() == band.vertices.size() && band.uvs[0] == .5f && band.uvs[1] == .25f, "stroke: uvs on the white block");
  expandStrokes(list);
  check(list.items.size() == 3, "stroke: expanding twice changes nothing");
  // A needle's tip is bevelled instead of reaching far out.
  it.vertices = {0, 0, 100, 1, 0, 2};
  list.items = {it};
  expandStrokes(list);
  float maxX = 0;
  for (size_t i = 0; i < list.items[1].vertices.size(); i += 2) maxX = std::max(maxX, list.items[1].vertices[i]);
  check(maxX < 101.1f, "stroke: sharp corners are bevelled");
}

// ---------- Additive animation tracks (spec §6) ----------

static void additiveTracks() {
  const std::string root = OPENBONE_REPO_ROOT;
  // layers: hip > torso > arm; walk keys hip x, torso and arm rotation; breathe keys torso rotation and scaleY, arm
  // rotation and the chest colour; recoil keys torso rotation, hip x and the arm's inherit mode.
  auto doc = loadFile(root + "/conformance/fixtures/layers.obone");
  const char* names[3] = {"hip", "torso", "arm"};
  auto pose = [&](const Instance& inst) {
    std::vector<double> out;
    for (const char* n : names) {
      const Bone* b = inst.skeleton->findBone(n);
      out.insert(out.end(), {b->x, b->y, b->rotation, b->scaleX, b->scaleY});
    }
    return out;
  };
  auto setup = [&](const Instance& inst) {
    std::vector<double> out;
    for (const char* n : names) {
      const BoneData& d = *inst.skeleton->findBone(n)->data;
      out.insert(out.end(), {d.x, d.y, d.rotation, d.scaleX, d.scaleY});
    }
    return out;
  };
  auto alone = [&](const char* anim, double t) {
    auto inst = std::make_unique<Instance>(doc);
    inst->play(anim, true);
    inst->advance(0);
    inst->advance(t);
    return inst;
  };
  {
    // The track adds its change from the setup pose to the tracks below; the chest colour blends in fully.
    Instance inst(doc);
    inst.animationState->setAnimation(0, "walk", true, 0.0);
    inst.animationState->setAnimation(1, "breathe", true, 0.0)->additive = true;
    inst.advance(0);
    inst.advance(0.4);
    auto walk = alone("walk", 0.4), breathe = alone("breathe", 0.4);
    const auto got = pose(inst), w = pose(*walk), b = pose(*breathe), s0 = setup(inst);
    for (size_t k = 0; k < got.size(); k++) near(got[k], w[k] + (b[k] - s0[k]), "additive track adds its change");
    check(inst.skeleton->slots[0]->color == breathe->skeleton->slots[0]->color, "additive track blends the colour");
  }
  {
    // alpha scales the added change.
    auto run = [&](double alpha) {
      auto inst = std::make_unique<Instance>(doc);
      inst->animationState->setAnimation(0, "walk", true, 0.0);
      auto e = inst->animationState->setAnimation(1, "breathe", true, 0.0);
      e->additive = true;
      e->alpha = alpha;
      inst->advance(0);
      inst->advance(0.6);
      return inst;
    };
    auto full = run(1), half = run(0.5), walk = alone("walk", 0.6);
    auto torso = [](const Instance& i) { return i.skeleton->findBone("torso"); };
    near(torso(*half)->rotation - torso(*walk)->rotation, (torso(*full)->rotation - torso(*walk)->rotation) / 2, "additive alpha rotation");
    near(torso(*half)->scaleY - torso(*walk)->scaleY, (torso(*full)->scaleY - torso(*walk)->scaleY) / 2, "additive alpha scaleY");
  }
  {
    // Over nothing it poses like the animation alone.
    Instance inst(doc);
    inst.animationState->setAnimation(0, "breathe", true, 0.0)->additive = true;
    inst.advance(0);
    inst.advance(0.3);
    const auto got = pose(inst), want = pose(*alone("breathe", 0.3));
    for (size_t k = 0; k < got.size(); k++) near(got[k], want[k], "additive over nothing");
  }
  {
    // A fade between additive entries: no pop at the start, ends on the new one.
    Instance inst(doc);
    inst.animationState->setAnimation(0, "walk", true, 0.0);
    inst.animationState->setAnimation(1, "breathe", true, 0.0)->additive = true;
    inst.advance(0);
    inst.advance(0.5);
    const auto before = pose(inst);
    inst.animationState->setAnimation(1, "recoil", false, 0.2)->additive = true;
    inst.advance(0);
    const auto atStart = pose(inst);
    for (size_t k = 0; k < before.size(); k++) near(atStart[k], before[k], "additive fade starts without a pop");
    inst.advance(0.3);
    const auto got = pose(inst), w = pose(*alone("walk", 0.8)), r = pose(*alone("recoil", 0.3)), s0 = setup(inst);
    for (size_t k = 0; k < got.size(); k++) near(got[k], w[k] + (r[k] - s0[k]), "additive fade ends on the new entry", 1e-5);
  }
  {
    // An inherit key switches the mode only from a half-mixed entry.
    auto at = [&](double alpha) {
      Instance inst(doc);
      inst.animationState->setAnimation(0, "walk", true, 0.0);
      auto e = inst.animationState->setAnimation(1, "recoil", false, 0.0);
      e->additive = true;
      e->alpha = alpha;
      inst.advance(0);
      inst.advance(0.2);
      return inst.skeleton->findBone("arm")->inherit;
    };
    check(at(1) == Inherit::NoRotation, "additive inherit key at alpha 1");
    check(at(0.4) == Inherit::Normal, "additive inherit key below half");
  }
  {
    // Kept by saveState / restoreState.
    Instance a(doc);
    a.animationState->setAnimation(0, "walk", true, 0.0);
    a.animationState->setAnimation(1, "breathe", true, 0.0)->additive = true;
    a.advance(0);
    a.advance(0.7);
    const std::string st = a.saveState();
    const auto j = nlohmann::json::parse(st);
    check(j["animationState"]["tracks"][1]["additive"] == true && !j["animationState"]["tracks"][0].contains("additive"), "additive saved only when set");
    Instance b(doc);
    b.restoreState(st);
    for (int i = 0; i < 30; i++) {
      a.advance(1.0 / 60);
      b.advance(1.0 / 60);
    }
    check(pose(b) == pose(a), "additive restored");
  }
  {
    // C API: ob_instance_play_mix, ob_instance_set_track_additive, ob_instance_set_track_alpha.
    ob_document* cd = ob_document_load_file((root + "/conformance/fixtures/layers.obone").c_str());
    ob_instance* ci = ob_instance_create(cd, 0);
    check(ob_instance_set_track_additive(ci, 1, 1) == 0, "C additive on an empty track fails");
    check(ob_instance_play_mix(ci, "walk", 1, 0, 0) == 1, "C play_mix");
    check(ob_instance_play_mix(ci, "breathe", 1, 1, -1) == 1, "C play_mix default fade");
    check(ob_instance_set_track_additive(ci, 1, 1) == 1 && ob_instance_set_track_alpha(ci, 1, 0.5) == 1, "C set additive and alpha");
    check(ob_instance_play_mix(ci, "nope", 1, 2, 0) == 0, "C play_mix unknown animation");
    ob_instance_free(ci);
    ob_document_free(cd);
  }
}

// ---------- Skin sets (spec §8.1) ----------

static void skinSets() {
  const std::string root = OPENBONE_REPO_ROOT;
  // skinSets: hat (head, feather on the plume slot, skin bone plume), coat (cloak), gold (head); sets outfit = hat +
  // coat, parade = hat + gold.
  auto doc = loadFile(root + "/conformance/fixtures/skinSets.obone");
  check(doc->skeleton.skinSets.size() == 2 && doc->skeleton.skinSetSkins.size() == 2, "skin sets parsed");
  const SkinData* hat = doc->findSkin("hat");
  const SkinData* gold = doc->findSkin("gold");
  const SkinData* parade = doc->findSkin("parade");
  check(parade && parade->name == "parade" && parade->id == doc->skeleton.skinSets[1].id, "set found by name");
  check(doc->findSkin(doc->skeleton.skinSets[1].id) == parade, "set found by id");
  check(parade->bones == hat->bones, "set bones are the union");
  Instance inst(doc);
  inst.skeleton->setSkin(std::string("parade"));
  inst.advance(0);
  const Slot* head = inst.skeleton->findSlot("head");
  const Slot* plume = inst.skeleton->findSlot("plume");
  check(inst.skeleton->getAttachment(*head) == gold->attachments.at(head->data->id).find("head"), "later skin wins");
  check(inst.skeleton->getAttachment(*plume) == hat->attachments.at(plume->data->id).find("feather") || !plume->attachmentName,
        "earlier skin's other attachments stay");
  check(inst.skeleton->findBone("plume")->active, "set activates its skins' bones");
  check(nlohmann::json::parse(inst.saveState())["skeleton"]["skin"] == parade->id, "saveState writes the set id");
  Instance copy(doc);
  copy.restoreState(inst.saveState());
  check(copy.skeleton->skin == parade, "restoreState finds the set");
  // C API: a set by name; set names listed.
  ob_document* cd = ob_document_load_file((root + "/conformance/fixtures/skinSets.obone").c_str());
  ob_instance* ci = ob_instance_create(cd, 0);
  check(ob_document_skin_set_count(cd) == 2 && std::string(ob_document_skin_set_name(cd, 0)) == "outfit", "C skin set names");
  check(ob_instance_set_skin(ci, "outfit") == 1 && ob_instance_set_skin(ci, "nope") == 0, "C set skin set");
  ob_instance_free(ci);
  ob_document_free(cd);
}

// ---------- Two-bone IK with uneven scale (spec §7.1), as packages/runtime/test/uneven-ik.test.ts ----------

static void unevenIk() {
  using nlohmann::json;
  using Point = std::array<double, 2>;
  /** The lower bone's tip, posed as given (no goal) or by the IK constraint. */
  auto arm = [](const json& base, const json& upper, const json& lower, const Point* goal, const json& ik = json::object()) -> Point {
    auto bone = [](const char* id, const char* parent, double x, double y, double length, const json& more) {
      json b = {{"id", id}, {"name", id}, {"parent", nullptr}, {"length", length}, {"x", x}, {"y", y}, {"rotation", 0}, {"scaleX", 1}, {"scaleY", 1}, {"shearX", 0}, {"shearY", 0}, {"inherit", "normal"}};
      if (parent) b["parent"] = parent;
      b.update(more);
      return b;
    };
    json bones = json::array({bone("base", nullptr, 0, 0, 5, base), bone("upper", "base", 0, 0, 10, upper), bone("lower", "upper", 10, 0, 10, lower)});
    json constraints = json::array();
    if (goal) {
      bones.push_back(bone("goal", nullptr, (*goal)[0], (*goal)[1], 0, json::object()));
      json c = {{"id", "ik"}, {"name", "ik"}, {"bones", {"upper", "lower"}}, {"target", "goal"}, {"mix", 1}, {"bendPositive", true}};
      c.update(ik);
      constraints.push_back(c);
    }
    const json doc = {{"format", "openbone"}, {"version", 1}, {"name", "arm"}, {"skeleton", {{"bones", bones}, {"slots", json::array()}, {"skins", json::array()}, {"ik", constraints}}}};
    Instance inst(loadJson(doc.dump()));
    inst.skeleton->setToSetupPose();
    inst.skeleton->updateWorldTransform();
    const Bone* b = inst.skeleton->findBone("lower");
    return {b->world.x + b->world.a * b->data->length, b->world.y + b->world.c * b->data->length};
  };
  auto near = [](const Point& got, const Point& want, double tol, const std::string& what) {
    check(std::hypot(got[0] - want[0], got[1] - want[1]) < tol, what + ": " + std::to_string(got[0]) + ", " + std::to_string(got[1]));
  };
  const json none = json::object(), stretched = {{"scaleX", 2}};
  const Point close{20, 10}, away{300, 0};
  for (bool bend : {true, false}) near(arm(none, stretched, none, &close, {{"bendPositive", bend}}), close, 1e-3, "IK with a stretched upper bone");
  near(arm(none, stretched, none, &away), {40, 0}, 1e-2, "uneven IK points at a target out of reach");
  near(arm(none, stretched, none, &away, {{"stretch", true}}), away, 1e-2, "uneven IK stretches to the target");
  // Every pose the arm can take, whatever the scale, shear and mirroring above it.
  uint32_t seed = 3;
  auto rnd = [&seed](double a, double b) {
    seed = seed * 1664525u + 1013904223u;
    return a + (b - a) * (seed / 4294967296.0);
  };
  for (int i = 0; i < 300; i++) {
    const double mirror = rnd(0, 1) < 0.3 ? -1 : 1;
    const json base = {{"rotation", rnd(-180, 180)}, {"scaleX", rnd(0.4, 2.5) * mirror}, {"scaleY", rnd(0.4, 2.5)}, {"shearY", rnd(-25, 25)}};
    json upper = {{"scaleX", rnd(0.4, 2.5)}, {"scaleY", rnd(0.4, 2.5)}, {"shearX", rnd(-20, 20)}};
    json lower = {{"y", rnd(-3, 3)}, {"scaleX", rnd(0.5, 2)}, {"shearX", rnd(-20, 20)}};
    json turnedUpper = upper, turnedLower = lower;
    turnedUpper["rotation"] = rnd(-180, 180);
    turnedLower["rotation"] = rnd(-180, 180);
    const Point goal = arm(base, turnedUpper, turnedLower, nullptr);
    near(arm(base, upper, lower, &goal, {{"bendPositive", rnd(0, 1) < 0.5}}), goal, 1e-3, "uneven IK reaches pose " + std::to_string(i));
  }
}

// ---------- Delayed timelines and deform keys per influence (spec §5, §8.3) ----------

static void lateTimelines() {
  auto doc = loadJson(R"({"format":"openbone","version":2,"requires":["delayedTimelines","influenceDeforms"],"name":"t",
    "skeleton":{"bones":[{"id":"b","name":"b","parent":null,"x":5}],"slots":[{"id":"s","name":"s","bone":"b","attachment":"m"}],"skins":[]},
    "animations":[
      {"id":"late","name":"late","duration":2,"timelines":[
        {"target":"bone","id":"b","property":"x","delayed":true,"keys":[{"time":1,"value":50}]},
        {"target":"bone","id":"b","property":"inherit","delayed":true,"keys":[{"time":1,"value":"noRotationStretch"}]}]},
      {"id":"vertex","name":"vertex","duration":1,"timelines":[{"target":"deform","id":"s","property":"deform","attachment":"m","keys":[{"time":0,"value":[4,8]}]}]},
      {"id":"influence","name":"influence","duration":1,"timelines":[{"target":"deform","id":"s","property":"deform","attachment":"m","layout":"influences","keys":[{"time":0,"value":[2,4,6,8]}]}]}]})");
  Instance inst(doc);
  Skeleton& sk = *inst.skeleton;
  auto anim = [&](const char* id) -> const AnimationData& { return *doc->animationById(id); };
  sk.setToSetupPose();
  applyAnimation(sk, anim("late"), 0.99, 1);
  check(sk.bones[0]->x == 5 && sk.bones[0]->inherit == Inherit::Normal, "delayed timelines wait for their first key");
  applyAnimation(sk, anim("late"), 1, 1);
  check(sk.bones[0]->x == 50 && sk.bones[0]->inherit == Inherit::NoRotationStretch, "delayed timelines play from their first key");
  const Slot& slot = *sk.slots[0];
  applyAnimation(sk, anim("vertex"), 0, 1);
  applyAnimation(sk, anim("influence"), 0, 0.25);
  check(slot.deform.at("m") == std::vector<double>{3, 6} && slot.deformInfluences.at("m") == std::vector<double>{0.5, 1, 1.5, 2}, "deform layouts cross-fade");
  applyAnimation(sk, anim("influence"), 0, 1);
  check(!slot.deform.count("m") && slot.deformInfluences.at("m") == std::vector<double>{2, 4, 6, 8}, "a deform layout replaces the other");
  sk.setToSetupPose();
  check(slot.deformInfluences.empty(), "setup pose clears deform offsets per influence");
}

/** Script calls reuse one compiled caller per function; they must act like a fresh `fn(...args)` each time. */
static void scriptCalls() {
  auto host = createQuickJsHost();
  if (!host) return;  // built without scripts
  std::string log;
  auto load = [&](const std::string& code) {
    ScriptData s;
    s.name = "t";
    s.code = code;
    return host->load(s, [&](const std::string& method, const std::string& args) -> std::optional<std::string> {
      log += method + args + ";";
      return std::nullopt;
    });
  };
  auto error = [](ScriptHandle& h, const std::string& fn, const std::string& args) -> std::string {
    try {
      h.call(fn, args);
    } catch (const std::exception& e) {
      return e.what();
    }
    return "";
  };
  auto h = load("let n = 0; const add = (a, b) => { n += a + b; ob.log(n, typeof __args); };"
                "function swap() { ob.log('one'); swap = () => ob.log('two'); }"
                "function bad(x) { if (x) throw new TypeError('no'); ob.log('fine'); } function spin() { for (;;); }");
  h->call("add", "[1,2]");
  h->call("add", "[3,4]");
  expect(log, "log[3,\"undefined\"];log[10,\"undefined\"];", "const functions, state between calls");
  log.clear();
  h->call("swap", "[]");
  h->call("swap", "[]");
  expect(log, "log[\"one\"];log[\"two\"];", "a function replaced by the script");
  log.clear();
  expect(error(*h, "bad", "[true]"), "[script t.bad] TypeError: no", "script error");
  expect(error(*h, "bad", "[false]"), "", "call after an error");
  expect(error(*h, "missing", "[]"), "[script t.missing] ReferenceError: missing is not defined", "missing function");
  check(!error(*h, "spin", "[]").empty(), "endless loop is stopped");
  check(!error(*h, "spin", "[]").empty(), "endless loop is stopped again");
  expect(error(*h, "bad", "[false]"), "", "call after a timeout");
  expect(log, "log[\"fine\"];log[\"fine\"];", "calls still run after errors");
}

int main(int argc, char** argv) {
  if (argc >= 3) {
    // openbone_unit <a.obonb> <a.decoded.obone>...: binary decoding matches the TypeScript decoder.
    int bad = 0;
    for (int i = 1; i + 1 < argc; i += 2) bad += compareDocs(argv[i], argv[i + 1]);
    std::printf(bad ? "binary FAILED\n" : "binary OK\n");
    return bad ? 1 : 0;
  }
  {
    // Inverse masks: the complement of a concave polygon in a rectangle covers exactly rect area − polygon area,
    // in either winding.
    std::vector<float> l = {0, 0, 40, 0, 40, 40, 20, 10, 0, 40};  // concave arrow, counter-clockwise
    for (int pass = 0; pass < 2; pass++) {
      std::vector<float> v;
      std::vector<uint16_t> idx;
      clipComplement(l, -100, -100, 100, 100, v, idx);
      double area = 0;
      for (size_t t = 0; t + 2 < idx.size(); t += 3) {
        const float *a = &v[idx[t] * 2], *b = &v[idx[t + 1] * 2], *c = &v[idx[t + 2] * 2];
        area += std::fabs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      }
      // Polygon area: 40·40 − the notch (40·30/2).
      const double want = 200.0 * 200.0 - (1600 - 600);
      if (std::fabs(area - want) > 1e-3) {
        std::printf("FAIL clipComplement pass %d: area %g, want %g\n", pass, area, want);
        failures++;
      }
      std::vector<float> r;  // reverse the winding for the second pass
      for (size_t i = l.size(); i >= 2; i -= 2) r.insert(r.end(), {l[i - 2], l[i - 1]});
      l = r;
    }
  }
  mixChains();
  vertexColors();
  skinKeysAndFades();
  playbackState();
  drawOrderFolders();
  boundingCircles();
  nestedSkeletons();
  versionCheck();
  rootMotion();
  cpuClipping();
  strokes();
  additiveTracks();
  skinSets();
  unevenIk();
  lateTimelines();
  scriptCalls();
  expect(jsNumberToString(0.1), "0.1", "String(0.1)");
  expect(jsNumberToString(1e21), "1e+21", "String(1e21)");
  expect(jsNumberToString(123456789012345680000.0), "123456789012345680000", "String(1.2e20)");
  expect(jsNumberToString(1.5e-7), "1.5e-7", "String(1.5e-7)");
  expect(jsNumberToString(0.000001), "0.000001", "String(1e-6)");
  expect(jsNumberToString(-42), "-42", "String(-42)");
  expect(jsToFixed(2.5, 0), "3", "(2.5).toFixed(0)");
  expect(jsToFixed(1.005, 2), "1.00", "(1.005).toFixed(2)");
  expect(jsToFixed(0.125, 2), "0.13", "(0.125).toFixed(2)");
  expect(jsToFixed(-0.0001, 2), "-0.00", "(-0.0001).toFixed(2)");
  expect(jsToFixed(1234.5678, 1), "1234.6", "(1234.5678).toFixed(1)");
  expect(jsToFixed(0.006, 2), "0.01", "(0.006).toFixed(2)");
  expect(jsNumberToString(jsRoundPrecision(double(0.42f), 7)), "0.42", "Number(f32(0.42).toPrecision(7))");
  expect(formatNumber(12345.678, "#,##0"), "12,346", "#,##0");
  expect(formatNumber(2.349, "0.00x"), "2.35x", "0.00x");
  expect(formatNumber(2.3, "0.0#"), "2.3", "0.0#");
  expect(formatNumber(0.5, "#.##"), ".5", "#.##");
  expect(formatNumber(0.256, "0%"), "26%", "0%");
  expect(formatNumber(5, "+0"), "+5", "+0");
  expect(formatNumber(1234.5, "$#,##0.00"), "$1,234.50", "$#,##0.00");
  expect(formatTemplate("Score {score:#,##0} {{x}} {missing}", [](const std::string& n) { return n == "score" ? Value::number(1234567) : Value(); }),
         "Score 1,234,567 {x} {missing}", "template");
  expect(formatTemplate("{a}", [](const std::string&) { return Value::number(0.1 + 0.2); }), "0.3", "plain number");
  // earcut 3.2.4 output for this quad (checked against the npm package)
  auto tri = earcut({10, 0, 0, 50, 60, 60, 70, 10});
  std::string s;
  for (auto i : tri) s += std::to_string(i) + ",";
  expect(s, "1,0,3,1,3,2,", "earcut");
  std::printf(failures ? "%d failures\n" : "unit OK\n", failures);
  return failures ? 1 : 0;
}
