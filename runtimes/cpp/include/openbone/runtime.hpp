// OpenBone C++ runtime: skeleton posing, animation, state machines, draw lists.
// A port of packages/runtime (the TypeScript reference); docs/runtime-spec.md is the contract.
// SPDX-License-Identifier: MIT
#pragma once

#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "document.hpp"

namespace openbone {

struct Affine {
  double a = 1, b = 0, c = 0, d = 1, x = 0, y = 0;
};

struct LocalTransform {
  double x = 0, y = 0, rotation = 0, scaleX = 1, scaleY = 1, shearX = 0, shearY = 0;
};

class Skeleton;

class Bone {
 public:
  explicit Bone(const BoneData& data);
  const BoneData* data;
  Bone* parent = nullptr;
  std::vector<Bone*> children;
  /** Local pose written by animations and scripts. */
  double x = 0, y = 0, rotation = 0, scaleX = 1, scaleY = 1, shearX = 0, shearY = 0;
  Inherit inherit = Inherit::Normal;
  /** False while the bone is skin-only and the skin lacks it, or belongs to a hidden nested skeleton. */
  bool active = true;
  /** The skin part of `active` (nested skeletons hide bones on top of it each frame). */
  bool skinActive = true;
  /** Local values used for the world transform this frame (constraints may change them). */
  LocalTransform applied;
  Affine world;

  const std::string& name() const { return data->name; }
  void setToSetupPose();
  void resetApplied();
  void updateWorld(const Affine& root);
  void syncApplied(const Affine& root);
  void updateSubtree(const Affine& root, bool includeSelf = true);
  double get(BoneProp p) const;
  void set(BoneProp p, double v);
  double worldRotation() const;
};

class Slot {
 public:
  Slot(const SlotData& data, Bone* bone);
  const SlotData* data;
  Bone* bone;
  RGBA color{1, 1, 1, 1};
  std::optional<RGBA> dark;
  std::optional<std::string> attachmentName;
  /** Attachment fade (a keyed `fade`): the attachment fading out, and how far the fade is (0..1). While set, the old
   * attachment is drawn under the shown one; reset by setToSetupPose. */
  std::optional<std::string> fadeFrom;
  double fadeProgress = 1;
  /** Mesh/path deform offsets by attachment name. */
  std::unordered_map<std::string, std::vector<double>> deform;
  /** Deform offsets per bone influence (timelines with `layout: "influences"`), added on top of `deform`. */
  std::unordered_map<std::string, std::vector<double>> deformInfluences;
  std::unordered_map<std::string, double> sequenceFrames;
  const std::string& name() const { return data->name; }
  void setToSetupPose();
};

/** The texture a draw item samples: an image asset or an atlas page (or the built-in particle dot). */
struct TextureRef {
  Id id;
  double width = 0, height = 0;
  /** The image asset or atlas page (null for the particle dot). */
  const std::string* src = nullptr;
};

inline const char* const PARTICLE_DOT_TEXTURE = "@openbone/particle-dot";
constexpr int PARTICLE_DOT_SIZE = 64;
/** Alpha of the soft round particle sprite at distance r from its centre (0 = centre, 1 = edge). */
double particleDotAlpha(double r);

struct TextDraw {
  std::string content, font;
  double size = 16, weight = 400;
  TextAlign align = TextAlign::Center;
  double width = 0, height = 0;
  RGBA fill{1, 1, 1, 1};
  std::optional<RGBA> outline;
  double outlineWidth = 0;
  /** Box centre to world (skeleton space, y-up). */
  Affine matrix;
};

struct ClipRegion {
  const Slot* slot = nullptr;
  std::vector<float> polygon;
  std::vector<uint16_t> indices;
  /** Draw the clipped items only outside the polygon instead of inside it. */
  bool inverse = false;
};

/**
 * Triangles covering the rectangle (minX, minY)-(maxX, maxY) minus a clip polygon (x,y pairs): what an inverse mask lets
 * through, for engines without a stencil that can only clip to drawn geometry. The polygon is bridged into the
 * rectangle and earcut; choose a rectangle that contains it. Writes x,y pairs and triangle indices.
 */
void clipComplement(const std::vector<float>& polygon, double minX, double minY, double maxX, double maxY,
                    std::vector<float>& vertices, std::vector<uint16_t>& indices);

struct DrawItem {
  const Slot* slot = nullptr;
  const Attachment* attachment = nullptr;
  /** "region", "mesh", "sequence", "shape", "text", "particles" or "outline" (flat copies: `dark` = `color`). */
  const char* type = "";
  const ImageAsset* image = nullptr;
  std::optional<TextureRef> texture;
  std::vector<float> vertices;  // world x,y pairs
  std::vector<float> uvs;       // texture space, v down
  std::vector<uint16_t> indices;
  RGBA color{1, 1, 1, 1};
  std::optional<RGBA> dark;
  BlendMode blend = BlendMode::Normal;
  /** Index into DrawList::clips, or -1. */
  int clip = -1;
  /**
   * Per-vertex RGBA (4 floats per vertex, slot tint included; replaces `color`): set on particle batches and on meshes
   * with vertex colours (whose `color` stays the slot x attachment tint, for renderers that ignore `colors`).
   */
  std::vector<float> colors;
  bool isParticles = false;
  ParticleLook look = ParticleLook::Circle;
  int particleCount = 0;
  std::optional<TextDraw> text;
  /** Shapes with a stroke. */
  bool hasStroke = false;
  RGBA strokeColor{0, 0, 0, 1};
  double strokeWidth = 0;
};

struct DrawList {
  std::vector<DrawItem> items;
  std::vector<ClipRegion> clips;
};

/**
 * The part of a draw item inside a clipping mask, or outside it for an inverse mask, cut on the CPU: the item's
 * triangles are clipped against the mask's triangles (the complement of the polygon around both, for an inverse mask),
 * with uvs and per-vertex colours interpolated. For engines with no stencil buffer (SDL, SFML, Cocos2d-x samples).
 * `out` is a copy of `item` with the cut geometry and `clip` = -1. Returns false when nothing of the item is left.
 */
bool clipDrawItem(const DrawItem& item, const ClipRegion& clip, DrawItem& out);

/**
 * Turn the strokes of shapes into items of their own: each shape with a visible stroke is followed by a solid item with
 * the stroke's triangles (mitred corners), in the same texture, blend mode and mask, and its `hasStroke` is cleared.
 * For renderers that only draw triangles: call it on the draw list first.
 */
void expandStrokes(DrawList& list);

struct FiredEvent {
  std::string name;
  Id id;
  double time = 0, intValue = 0, floatValue = 0;
  std::string stringValue;
  std::optional<std::string> audio;
  std::optional<double> volume;
  std::string animation;
};

struct AudioCommand {
  enum class Type : uint8_t { Play, Stop, Fade, Mix } type = Type::Play;
  std::string id;
  // play
  Id sound, asset;
  std::optional<Id> bus;
  double volume = 1, rate = 1, fadeIn = 0;
  bool loop = false;
  std::string source;
  // stop: fade seconds; fade: duration
  double fade = 0, duration = 0;
  // mix: `bus` (nullopt = the master) muted or unmuted by a setMute action
  bool muted = false;
};

struct EmitterValues {
  std::optional<bool> emitting;
  std::optional<double> rate;
};

class ParticleEmitter;

/** Live constraint values (setup values overwritten by timelines and bindings). */
struct ConstraintValues {
  double v[static_cast<int>(CProp::Count)] = {};
  bool has[static_cast<int>(CProp::Count)] = {};
  double get(CProp p, double fallback = 0) const { return has[int(p)] ? v[int(p)] : fallback; }
  void set(CProp p, double x) { v[int(p)] = x; has[int(p)] = true; }
};

struct ConstraintRef {
  ConstraintKind kind;
  const void* data;
  const Id& id() const;
};

struct PhysicsState;
class SkeletonBounds;
/** Reads and writes playback states (spec §13); internal. */
struct PlaybackStateIO;

/**
 * Root motion for engine integrations: the translation that animations key on one bone (by default the first root
 * bone) is taken out of the pose and handed to the game, so a walk cycle moves the node instead of the skeleton. Set
 * it with Skeleton::rootMotion; after each advance, take() gives the movement since the last call in the bone's parent
 * space (skeleton space for a root bone, y up).
 *
 * Each animation that keys the bone's x or y adds its own movement over the frame's time step, loop wraps included,
 * mixed like the pose: tracks and state machine layers in the order they apply, each at its weight over what came
 * before. The bone is held at its setup position on the axes taken, so the skeleton stays where the node is.
 */
class RootMotion {
 public:
  /** Root motion from `bone` (name or id; empty = the first root bone). Throws std::runtime_error for an unknown bone. */
  explicit RootMotion(const Skeleton& skeleton, const std::string& bone = "");
  /** The bone whose translation is taken (id). */
  Id bone;
  /** Which axes are taken; an axis left out stays in the pose. */
  bool takeX = true, takeY = true;
  /** The movement since the last call (bone parent space), then starts again from zero. */
  std::pair<double, double> take();
  /** take() turned into skeleton space: through the bone's parent's world transform, or the skeleton's scale (flip). */
  std::pair<double, double> takeInSkeleton(const Skeleton& skeleton);
  /** Forget movement not taken yet (after a jump in time, a restore or a teleport). */
  void reset() { take(); }
  /** How far a timeline's value moves from total time `from` to `to`, counting loop wraps. */
  static double displacement(const AnimationData& anim, const Timeline& tl, double from, double to, bool loop);

  // Used by the animation state, the state machine and the skeleton.
  void beginFrame();
  void record(const AnimationData* anim, double from, double to, bool loop, double weight);
  void hold(Skeleton& skeleton) const;

 private:
  double frameX = 0, frameY = 0, totalX = 0, totalY = 0;
};

class Skeleton {
 public:
  explicit Skeleton(std::shared_ptr<const Document> doc);
  ~Skeleton();
  Skeleton(const Skeleton&) = delete;
  Skeleton& operator=(const Skeleton&) = delete;

  std::shared_ptr<const Document> docPtr;
  const Document& doc;
  std::vector<std::unique_ptr<Bone>> bones;
  std::vector<std::unique_ptr<Slot>> slots;
  std::vector<Slot*> drawOrder;
  const SkinData* skin = nullptr;
  std::unordered_map<Id, ConstraintValues> constraintValues;
  /** Placement of the skeleton (applied to root bones). */
  double x = 0, y = 0, scaleX = 1, scaleY = 1;
  /** Root motion taken from a bone for the game object (null: none). See RootMotion. */
  std::shared_ptr<RootMotion> rootMotion;
  double clock = 0;
  std::optional<double> animationTime;
  std::unordered_map<Id, double> inputValues;
  bool particleClockRealtime = true;
  std::unordered_map<Id, EmitterValues> particleValues;
  std::unordered_map<Id, std::string> textOverrides;
  /** Values for text templates by input name (the running state machine sets it). */
  std::function<Value(const std::string&)> textValues;

  Bone* findBone(const std::string& ref) const;
  Slot* findSlot(const std::string& ref) const;
  Bone* boneById(const Id& id) const;
  Slot* slotById(const Id& id) const;
  /** The bone / slot a document's timeline keys (remembered, so playback doesn't look ids up every frame). */
  Bone* boneOf(const Timeline& tl) const;
  Slot* slotOf(const Timeline& tl) const;

  void setSkin(const std::string* ref);
  void setSkin(const std::string& ref) { setSkin(&ref); }
  /** Apply a skin key (used by animations): a skin id, or none for the skin set before any skin key (the game's). */
  void applySkinKey(const std::optional<Id>& id);
  void updateActive();
  bool isConstraintActive(const Id& id) const { return !inactiveConstraints.count(id); }
  void setToSetupPose();
  void update(double dt);
  void updateWorldTransform();

  void resetParticles();
  void seekParticles(double t, const std::function<void(double)>& pose);
  void setEmitting(const std::string& slotRef, bool emitting);
  void restartEmitter(const std::string& slotRef);
  void emitParticles(const std::string& slotRef, double count);
  void resetPhysics();
  double unitScaleX() const;
  double unitScaleY() const;

  const Attachment* getAttachment(const Slot& slot) const;
  const Attachment* getAttachment(const Slot& slot, const std::optional<std::string>& name) const;
  std::vector<float> attachmentWorldVertices(const Slot& slot, const Attachment& att) const;
  std::string textContent(const Slot& slot, const Attachment& att) const;
  void setText(const std::string& slotRef, const std::optional<std::string>& text);
  double sequenceCounter(const Slot& slot, const Attachment& att) const;
  int sequenceFrame(const Slot& slot, const Attachment& att) const;

  DrawList drawList() const;
  /** World polygon used for hit-testing a slot (empty when it has none). */
  std::vector<float> hitPolygon(const Slot& slot) const;
  bool hitTest(const Slot& slot, double x, double y) const;
  /**
   * World centre x, y and radius of a bounding circle (`att.hasCircle`): the centre through the slot bone's world
   * transform, the radius scaled by sqrt|det| of it.
   */
  std::array<double, 3> boundingCircle(const Slot& slot, const Attachment& att) const;
  /** World outline of a bounding box: its polygon, or a bounding circle as 32 points. */
  std::vector<float> boundingOutline(const Slot& slot, const Attachment& att) const;
  /** Axis-aligned bounds of everything drawn plus bones: minX, minY, maxX, maxY. */
  std::array<double, 4> bounds() const;
  /** The active bounding boxes in the current pose (spec §8.10). A snapshot: take a new one after the pose changes. */
  SkeletonBounds boundingBoxes() const;
  const std::vector<ConstraintRef>& constraintOrder() const { return order; }

  Affine rootMatrix() const { return {scaleX, 0, 0, scaleY, x, y}; }

  /** Playback state (spec §13) of what moves in this skeleton (placement, skin, physics, particles, texts), as JSON. */
  std::string saveState() const;
  /** Put back a snapshot from saveState (of a skeleton of the same document). Pose it again before drawing. */
  void restoreState(const std::string& json);

  // Nested skeletons (spec §7.6). `name`: the nested skeleton's name or id; unknown ones throw std::runtime_error.
  /** A nested skeleton's clock (seconds). */
  double getNestedTime(const std::string& name) const;
  /** Set a nested skeleton's clock (seconds). */
  void setNestedTime(const std::string& name, double time);
  /**
   * Play another of a nested skeleton's animations (id, full name, or the name without the `nested/` prefix), or
   * nullopt to hold its setup pose. The clock restarts at 0 unless `restart` is false.
   */
  void setNestedAnimation(const std::string& name, const std::optional<std::string>& animation, bool restart = true);
  /** The animation a nested skeleton plays now (id), or nullopt. */
  std::optional<Id> nestedAnimation(const std::string& name) const;

 private:
  friend struct PlaybackStateIO;
  friend void applyAnimation(Skeleton&, const AnimationData&, double, double);
  struct Packed;
  std::unordered_map<Id, Bone*> boneMap;
  std::unordered_map<Id, Slot*> slotMap;
  std::unordered_map<Id, const ImageAsset*> images;
  std::unordered_map<Id, std::unique_ptr<Packed>> packed;
  bool hasWhite = false;
  const AtlasPage* whitePage = nullptr;
  double whiteU = 0, whiteV = 0;
  std::unordered_map<Id, std::unique_ptr<PhysicsState>> physicsState;
  std::unordered_map<Id, double> inputDefaults;
  std::unordered_map<std::string, Value> inputDefaultsByName;
  double pendingDt = 0;
  mutable std::unique_ptr<std::unordered_map<Id, Affine>> setupCache;
  std::unordered_map<Id, std::unique_ptr<ParticleEmitter>> emitters;
  double particlePending = 0, particleFrac = 0;
  long long particleSteps = 0;
  std::vector<std::pair<Id, double>> pendingBursts;
  std::vector<ConstraintRef> order;
  std::unordered_set<Id> requiredBones, requiredConstraints;
  bool activeComputed = false;
  const SkinData* activeFor = nullptr;
  /** True while a skin key set the skin: the next setup pose puts back `skinBeforeKeys`. */
  bool keyedSkin = false;
  const SkinData* skinBeforeKeys = nullptr;
  std::unordered_set<Id> inactiveConstraints;
  /** Nested skeletons, in `skeleton.nested` order: clocks (nullopt = its offset) and animation overrides. */
  std::vector<std::optional<double>> nestedClocks;
  std::vector<std::optional<std::optional<Id>>> nestedAnimations;
  /** Constraints of hidden nested skeletons, skipped this frame. */
  std::unordered_set<Id> nestedOff;
  double nestedClock(size_t i) const;
  const std::optional<Id>& nestedAnimationAt(size_t i) const;
  size_t nestedIndex(const std::string& name) const;
  void applyNested();
  const Attachment* hitAttachment(const Slot& slot) const;
  mutable std::unordered_map<const Attachment*, std::vector<uint16_t>> triCache;
  /** Weighted attachments: the bone of every influence, vertex by vertex (null: not in the skeleton). */
  mutable std::unordered_map<const Attachment*, std::vector<Bone*>> weightBones;
  mutable std::unordered_map<const Timeline*, Bone*> timelineBones;
  mutable std::unordered_map<const Timeline*, Slot*> timelineSlots;

  ConstraintValues& values(const ConstraintRef& c);
  void applySliders();
  void applyIk(const IkConstraintData& c, ConstraintValues& v);
  void applyTransform(const TransformConstraintData& c, ConstraintValues& v);
  void applyTransformMap(const TransformConstraintData& c, Bone& target, const double* mixes);
  double transformSource(const TransformConstraintData& c, Bone& target, TransformChannel ch) const;
  void applyPath(const PathConstraintData& c, ConstraintValues& v);
  void applyPhysics(const PhysicsConstraintData& c, ConstraintValues& v, double dt);
  void stepParticles(double h);
  void advanceParticles(double dt);
  Affine setupWorldOf(const Id& id) const;
  bool sequenceItem(const Slot& slot, const Attachment& att, int index, DrawItem& out) const;
  bool particleItem(const Slot& slot, const Attachment& att, DrawItem& out) const;
  const std::vector<uint16_t>& triangulated(const Attachment& att, const std::vector<double>& outline) const;
};

// ---------------- Bounding boxes (runtime/bounds.ts, spec §8.10) ----------------

/** One active bounding box: the world polygon (or circle) of a slot's current bounding-box attachment. */
struct BoundingBoxPolygon {
  const SlotData* slot = nullptr;
  const Attachment* attachment = nullptr;
  /** World x,y pairs (skeleton space, y up: the draw list's coordinates), float32 like the reference. Empty for a circle. */
  std::vector<float> vertices;
  /** A bounding circle: world centre x, y and radius (`isCircle`). */
  bool isCircle = false;
  double cx = 0, cy = 0, radius = 0;
  double minX = 0, minY = 0, maxX = 0, maxY = 0;
};

/**
 * The active bounding boxes of a skeleton for one pose (like Spine's SkeletonBounds): every slot, in draw order,
 * whose bone is active and whose current attachment is a bounding box with at least 3 vertices. The snapshot does
 * not reference the Skeleton (only document data), so it outlives it as long as the Document does.
 * Queries return indices into `boxes` (-1 / empty when none). With no box the overall AABB is all zeros and every
 * query returns nothing.
 */
class SkeletonBounds {
 public:
  SkeletonBounds() = default;
  explicit SkeletonBounds(const Skeleton& skeleton) { update(skeleton); }
  /** Recompute the polygons from the skeleton's current world pose. */
  SkeletonBounds& update(const Skeleton& skeleton);

  std::vector<BoundingBoxPolygon> boxes;
  double minX = 0, minY = 0, maxX = 0, maxY = 0;

  /** The point is inside the overall AABB (edges included). */
  bool aabbContainsPoint(double x, double y) const;
  /** The overall AABB overlaps the rectangle (edges included). */
  bool aabbIntersects(double minX, double minY, double maxX, double maxY) const;
  /** The first box (draw order) containing the point, or -1. */
  int containsPoint(double x, double y) const;
  /** Every box containing the point, in draw order. */
  std::vector<int> containsPointAll(double x, double y) const;
  /** The first box the segment touches (crosses an edge or starts inside), or -1. */
  int intersectsSegment(double x1, double y1, double x2, double y2) const;
  std::vector<int> intersectsSegmentAll(double x1, double y1, double x2, double y2) const;
  /** The first overlapping pair {mine, theirs} (mine outer loop, theirs inner, draw order), or nullopt. */
  std::optional<std::pair<int, int>> intersectsBounds(const SkeletonBounds& other) const;
};

/** Closed segments p1-p2 and p3-p4 cross or touch (parallel ones never count). */
bool segmentsIntersect(double x1, double y1, double x2, double y2, double x3, double y3, double x4, double y4);
/** Squared distance from (px, py) to the closed segment p1-p2. */
double segmentDistanceSq(double px, double py, double x1, double y1, double x2, double y2);

// ---------------- Animation ----------------

/**
 * How an animation being faded out is applied during a cross-fade: its blending timelines that none of `into` key
 * use `alpha` (the outgoing weight, 1 - mix) instead of the full weight, so they ease back to the pose underneath
 * (the setup pose on the first track / layer) instead of holding and snapping when the fade ends.
 */
struct MixOut {
  const std::vector<const AnimationData*>& into;
  double alpha;
};

/** One cross-fade that is fading in over an older pose: what it plays and its (eased) weight, 0..1. */
struct MixLink {
  std::vector<const AnimationData*> animations;
  double weight = 1;
};

/**
 * Where an animation sits in a chain of cross-fades (a fade interrupted by another fade keeps fading out instead of
 * popping). `newer`: the fades started after this one, newest first. `weight`: this one's own eased fade-in weight
 * (1 when it isn't fading in).
 *
 * Every blending value ends up a weighted mix of the chain and the pose underneath. Going from the newest fade to the
 * oldest, a fade that keys the value takes `remaining * weight` of it, and every fade (keying it or not) leaves
 * `remaining * (1 - weight)` for the older ones, so values a newer fade doesn't key ease towards the pose underneath.
 * Applied oldest first, each animation lerps by its share over what is left. With one fade this is MixOut.
 */
struct MixChain {
  std::vector<MixLink> newer;
  double weight = 1;
};

/** The lerp weight a chain member applies a blending timeline with (see MixChain). */
double chainAlpha(const MixChain& chain, const Timeline& tl);

/** Pose `sk` with `anim` at local time `time`, blended over the current pose by `alpha`. */
void applyAnimation(Skeleton& sk, const AnimationData& anim, double time, double alpha = 1);
/** The same, for an animation being faded out (see MixOut). */
void applyAnimation(Skeleton& sk, const AnimationData& anim, double time, double alpha, const MixOut& mixOut);
/** The same, for a member of a chain of cross-fades (see MixChain). */
void applyAnimation(Skeleton& sk, const AnimationData& anim, double time, double alpha, const MixChain& chain);
double localTime(const AnimationData& anim, double total, bool loop);
/**
 * A draw order folder key (spec §5.1): the folder's slots keep the places they hold in the draw order now and are
 * reordered among those places (unlisted ones keep their setup place within the folder, the listed fill the rest).
 */
void applyFolderOrder(Skeleton& sk, const std::vector<Id>& slots, const std::vector<Id>& order);
std::vector<FiredEvent> eventsBetween(const Document& doc, const AnimationData& anim, double prev, double next, bool loop);

// ---------------- Audio ----------------

struct PlayOptions {
  std::optional<double> volume, rate;
  std::optional<bool> loop;
  std::optional<std::string> owner, tag;
  std::string source;
};

/** Bookkeeping of playing sounds; turns play/stop requests into AudioCommands. */
class AudioDirector {
 public:
  AudioDirector(const Document& doc, std::function<void(const AudioCommand&)> out);
  void update(double dt);
  std::optional<std::string> play(const std::string& ref, const PlayOptions& o = {});
  void stop(const std::string& id, std::optional<double> fade = std::nullopt);
  void stopSound(const std::string& ref, std::optional<double> fade = std::nullopt);
  void stopOwner(const std::string& owner, double fade = 0, bool all = false);
  void fade(const std::string& id, double volume, double duration);
  void stopAll(double fade = 0);
  /** Whether a bus (nullopt = the master) is muted now: a setMute override, else the document's flag. */
  bool isMuted(const std::optional<Id>& bus) const;
  /** Mute, unmute or toggle (nullopt) a bus or the master; emits a Mix command. Returns the new state. */
  bool setMute(const std::optional<Id>& bus, std::optional<bool> muted);
  double time = 0;

 private:
  struct Playing {
    std::string id;
    SoundData sound;
    std::optional<std::string> owner, tag;
    bool loop;
    double volume, startedAt, endsAt;
  };
  const Document& doc;
  std::function<void(const AudioCommand&)> out;
  std::vector<Playing> playing;
  std::map<std::string, bool> mutes;  // bus id, "" = master
};

void playAudioKeys(AudioDirector& dir, const AnimationData& anim, double prev, double next, bool loop, const std::string& owner);

// ---------------- AnimationState ----------------

class TrackEntry {
 public:
  TrackEntry(const AnimationData* anim, bool loop);
  std::string uid;
  const AnimationData* animation;
  bool loop;
  double time = 0, prevTime = -1e-6, speed = 1, alpha = 1;
  /** The entry this one is fading in over (which may itself still be fading in over an older one). */
  std::shared_ptr<TrackEntry> mixingFrom;
  double mixTime = 0, mixDuration = 0;
  /** How the fade-in weight eases over `mixDuration`: linear or a bezier, like key curves. */
  Curve mixCurve;
  double completedLoops = 0;
  /**
   * Add this entry's change from the setup pose on top of the tracks below instead of replacing their pose: bone
   * x, y, rotation, scale and shear add (times `alpha`); other keys (colours, attachments, constraint values) blend in
   * by `alpha` as on any track. A fade on the track mixes the additive poses of its entries; this entry's flag decides
   * for the whole fade. Root motion records only non-additive entries.
   */
  bool additive = false;
  /** The eased fade-in weight, 0..1 (1 once the fade is over or when there is none). */
  double mixWeight() const;
  double duration() const { return animation->computedDuration; }
  double localTime() const;
  bool isComplete() const { return !loop && time >= duration(); }
};

class AnimationState {
 public:
  explicit AnimationState(Skeleton& sk);
  Skeleton& skeleton;
  std::vector<std::shared_ptr<TrackEntry>> tracks;
  double defaultMix = 0.2;
  /** Curve new fades use unless one is given: linear or a bezier. */
  Curve defaultMixCurve;
  AudioDirector audio;
  std::function<void(const FiredEvent&, int track)> onEvent;
  std::function<void(const TrackEntry&, int track)> onStart, onComplete;
  std::function<void(const AudioCommand&)> onAudio;

  /**
   * Play an animation on a track, fading from what it plays now over `mix` seconds (default `defaultMix`) with `curve`
   * (default `defaultMixCurve`). A fade that is still running keeps fading out underneath, so interrupting a fade
   * doesn't pop.
   */
  std::shared_ptr<TrackEntry> setAnimation(int track, const std::string& anim, bool loop = true, std::optional<double> mix = std::nullopt,
                                           std::optional<Curve> curve = std::nullopt);
  /** Queue an animation to start after the current one completes (non-looping) or after `delay` seconds. */
  std::shared_ptr<TrackEntry> addAnimation(int track, const std::string& anim, bool loop = true, double delay = 0, std::optional<double> mix = std::nullopt,
                                           std::optional<Curve> curve = std::nullopt);
  void clearTrack(int track);
  void clearTracks();
  void update(double dt);
  void apply();
  void apply(Skeleton& sk);
  /** Playback state (spec §13) of the tracks, their fades and the queue, as JSON. */
  std::string saveState() const;
  /** Put back a snapshot from saveState. Sounds already playing are left to the host; none are started. */
  void restoreState(const std::string& json);

 private:
  friend struct PlaybackStateIO;
  struct Queued { int track; std::shared_ptr<TrackEntry> entry; double delay, mix; };
  std::vector<Queued> queue;
  const AnimationData* resolve(const std::string& anim) const;
  void endEntry(TrackEntry* e, double fade = 0);
};

// ---------------- Scripts ----------------

/** A loaded script. Arguments and results cross as JSON text (like the QuickJS host in packages/scripting). */
class ScriptHandle {
 public:
  virtual ~ScriptHandle() = default;
  virtual bool has(const std::string& fn) = 0;
  /** Call `fn` with a JSON array of arguments. Throws std::runtime_error on script errors or timeouts. */
  virtual void call(const std::string& fn, const std::string& argsJson) = 0;
};

/** The `ob` API: method name + JSON array of args → JSON result (nullopt = undefined). May throw (becomes a JS error). */
using ScriptApi = std::function<std::optional<std::string>(const std::string& method, const std::string& argsJson)>;

class ScriptHost {
 public:
  virtual ~ScriptHost() = default;
  /** Load a script. Throws std::runtime_error on syntax errors / timeouts. */
  virtual std::unique_ptr<ScriptHandle> load(const ScriptData& script, ScriptApi api) = 0;
};

/** The embedded QuickJS host (16 ms per call, 50 ms per load, 8 MB heap), or null when built without scripts. */
std::shared_ptr<ScriptHost> createQuickJsHost(double timeoutMs = 16, size_t memoryLimit = 8 * 1024 * 1024);

// ---------------- State machine ----------------

class StateMachineInstance {
 public:
  StateMachineInstance(Skeleton& sk, const StateMachineData& data, std::shared_ptr<ScriptHost> host = nullptr);
  ~StateMachineInstance();
  Skeleton& skeleton;
  const StateMachineData& data;
  AudioDirector audio;

  std::function<void(const FiredEvent&)> onEvent;
  std::function<void(const std::string& layer, const std::string* from, const std::string& to)> onStateChange;
  std::function<void(const std::string& name, const Value& value)> onInputChange;
  std::function<void(const std::string& message)> onLog, onError;
  std::function<void(const AudioCommand&)> onAudio;

  Value getInput(const std::string& ref) const;
  /** Set an input by id or name (triggers fire). Unknown inputs throw std::runtime_error. */
  void setInput(const std::string& ref, const Value& value);
  void fire(const std::string& ref);
  /**
   * Mute, unmute or toggle (nullopt) a bus id (nullopt = the master). When a bool input owns that bus's mute, it goes
   * through the input so both stay in step. Returns the new state.
   */
  bool setBusMute(const std::optional<Id>& bus, std::optional<bool> muted);
  void setText(const std::string& slot, const std::optional<std::string>& text) { skeleton.setText(slot, text); }
  void setEmitter(const std::string& slotRef, bool emitting);
  /** Active state per layer: (layer name, state name, "exit", or nullopt). */
  std::vector<std::pair<std::string, std::optional<std::string>>> activeStates() const;
  /** Queue a pointer event in skeleton space (y-up); processed on the next advance(). */
  void pointer(PointerEvent type, double x, double y);
  void advance(double dt);
  void applyBindings();
  void clearOverrides();
  void dispose();
  /** Playback state (spec §13) of the machine (inputs, each layer's states and fades, pointer, overrides), as JSON. */
  std::string saveState() const;
  /**
   * Put back a snapshot from saveState (of this state machine; another id throws) and pose the skeleton from it.
   * Scripts start again (onStart runs); no sounds are started and no state changes are reported.
   */
  void restoreState(const std::string& json);

 private:
  friend struct PlaybackStateIO;
  struct Impl;
  std::unique_ptr<Impl> impl;
};

// ---------------- Instance ----------------

/** One skeleton driven by an AnimationState (play/queue) or by a state machine. */
class Instance {
 public:
  explicit Instance(std::shared_ptr<const Document> doc, std::shared_ptr<ScriptHost> host = nullptr);
  ~Instance();
  std::shared_ptr<const Document> doc;
  std::unique_ptr<Skeleton> skeleton;
  std::unique_ptr<AnimationState> animationState;
  std::unique_ptr<StateMachineInstance> stateMachine;

  std::function<void(const FiredEvent&)> onEvent;
  std::function<void(const AudioCommand&)> onAudio;
  std::function<void(const std::string& layer, const std::string* from, const std::string& to)> onStateChange;

  std::shared_ptr<TrackEntry> play(const std::string& animation, bool loop = true, int track = 0);
  /** Start a state machine by name or id (empty = the first). Throws if missing. */
  StateMachineInstance& useStateMachine(const std::string& name = "");
  void advance(double dt);
  void pointer(PointerEvent type, double x, double y);
  /**
   * Mute, unmute or toggle (nullopt) a bus by name or id ("music"), or the master with "" / "master", from outside the
   * artboard (game settings, page buttons). Emits a mix audio command like a mute-button listener. Returns the new
   * state, or nullopt when there is no such bus.
   */
  std::optional<bool> setBusMuted(const std::string& bus, std::optional<bool> muted);
  /** Whether a bus (name or id; "" / "master" = the master) is muted now; nullopt when there is no such bus. */
  std::optional<bool> isBusMuted(const std::string& bus) const;
  void dispose();
  DrawList drawList() const { return skeleton->drawList(); }

  /**
   * A snapshot of the playback (spec §13): the animation tracks or the state machine, physics, particles, skin and
   * placement, as JSON text. Store it in a save game or send it over the network; restoreState puts it back, here or in
   * an instance of the same document in any runtime, and advancing from there gives exactly the same frames.
   */
  std::string saveState() const;
  /**
   * Put back a snapshot from saveState and pose the skeleton from it. A state machine snapshot starts that machine
   * (its scripts start again); an animation snapshot stops any state machine. Sounds are left to the host. Throws
   * std::runtime_error for something that isn't a playback state or needs a newer runtime.
   */
  void restoreState(const std::string& json);
  /** A second instance of the same document (and script host) at exactly the same point of its playback. Callbacks are not copied. */
  std::unique_ptr<Instance> clone() const;

 private:
  std::shared_ptr<ScriptHost> host;
};

}  // namespace openbone
