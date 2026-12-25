/*
 * OpenBone C API: a stable, FFI-friendly surface over the C++ runtime (libopenbone).
 * Opaque handles, plain structs, no C++ types. Swift, Dart, C#, Python… can bind it directly.
 *
 * Lifetime rules
 *   - ob_document is immutable once loaded and may be shared by many instances; free it after its instances.
 *   - Strings and arrays returned by the API are owned by the library. Document strings live as long as the
 *     document; per-frame data (draw items, clips, events passed to callbacks) is valid until the next call that
 *     changes the instance (advance, update_draw_list, set_*, play, free).
 *   - Functions returning int return 1 (or a count) on success and 0 / -1 on failure; ob_last_error() then says why.
 *   - Not thread-safe per instance; different instances may be used from different threads.
 *
 * Coordinates are skeleton space: x right, y up, units = document pixels. ob_artboard_to_skeleton converts from the
 * document's artboard (y down, origin top-left).
 *
 * SPDX-License-Identifier: MIT
 */
#ifndef OPENBONE_H
#define OPENBONE_H

#include <stddef.h>
#include <stdint.h>

#if defined(OPENBONE_STATIC)
#define OB_API
#elif defined(_WIN32)
#if defined(OPENBONE_BUILDING_DLL)
#define OB_API __declspec(dllexport)
#else
#define OB_API __declspec(dllimport)
#endif
#else
#define OB_API __attribute__((visibility("default")))
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define OB_API_VERSION 1

typedef struct ob_document ob_document;
typedef struct ob_instance ob_instance;
typedef struct ob_bounds ob_bounds;

typedef enum ob_blend { OB_BLEND_NORMAL = 0, OB_BLEND_ADDITIVE = 1, OB_BLEND_MULTIPLY = 2, OB_BLEND_SCREEN = 3 } ob_blend;

typedef enum ob_pointer_type { OB_POINTER_DOWN = 0, OB_POINTER_UP = 1, OB_POINTER_MOVE = 4 } ob_pointer_type;

typedef enum ob_value_type { OB_VALUE_NONE = 0, OB_VALUE_BOOL = 1, OB_VALUE_NUMBER = 2, OB_VALUE_STRING = 3 } ob_value_type;

typedef enum ob_item_kind {
  OB_ITEM_REGION = 0,
  OB_ITEM_MESH = 1,
  OB_ITEM_SEQUENCE = 2,
  OB_ITEM_SHAPE = 3,
  OB_ITEM_TEXT = 4,
  OB_ITEM_PARTICLES = 5,
  /** Flat-coloured copies behind other slots (an outline or glow): draw it like an image; `dark` equals `color`. */
  OB_ITEM_OUTLINE = 6
} ob_item_kind;

/* OB_AUDIO_MIX: a setMute listener action muted (muted = 1) or unmuted `bus` (NULL = the master) on top of the
 * document's mix; apply it to that bus's gain (or every sound for the master). */
typedef enum ob_audio_type { OB_AUDIO_PLAY = 0, OB_AUDIO_STOP = 1, OB_AUDIO_FADE = 2, OB_AUDIO_MIX = 3 } ob_audio_type;

/** Instance creation flags. */
#define OB_INSTANCE_SCRIPTS 1 /* run document scripts in the embedded QuickJS sandbox (ignored when built without) */

/** A texture source: an image asset or an atlas page. `src` is a data: URL or a path relative to the document. */
typedef struct ob_texture_info {
  const char* id;
  const char* name;
  const char* src;
  double width, height;
  int is_atlas_page;
  int premultiplied_alpha; /* atlas pages only */
} ob_texture_info;

typedef struct ob_bone_info {
  const char* name;
  const char* parent; /* NULL for a root bone */
  double length;
  /* World matrix: x' = a*x + b*y + x0, y' = c*x + d*y + y0. */
  double a, b, c, d, x, y;
  int active;
} ob_bone_info;

/** One draw call worth of geometry, in draw order. Pointers stay valid until the instance changes. */
typedef struct ob_draw_item {
  const char* slot;
  const char* attachment;
  ob_item_kind kind;
  ob_blend blend;
  /** Texture id (image or atlas page id, or "@openbone/particle-dot"), NULL = untextured (solid colour). */
  const char* texture_id;
  const char* texture_src; /* NULL for the particle dot */
  double texture_width, texture_height;
  const float* vertices; /* x,y pairs, skeleton space */
  const float* uvs;      /* u,v pairs, 0..1 in the texture, v down */
  int vertex_count;
  const uint16_t* indices;
  int index_count;
  /** Tint (straight alpha). Ignored when `colors` is set. */
  float color[4];
  /** Two-colour tint: output = dark + (color - dark) * texture.rgb; has_dark = 0 means black (plain multiply). */
  int has_dark;
  float dark[3];
  /** Per-vertex RGBA (4 floats per vertex, tint included), or NULL: particle batches and meshes with vertex colours. */
  const float* colors;
  /** Index of the clipping mask (ob_instance_clip) this item is drawn inside, or -1. */
  int clip;
  /** Text attachments: resolved content and style; the box (width × height) is centred on text_matrix's origin. */
  const char* text;
  const char* font;
  double font_size, font_weight;
  int text_align; /* 0 left, 1 center, 2 right */
  double text_width, text_height;
  float text_fill[4];
  int has_outline;
  float text_outline[4];
  double outline_width;
  double text_matrix[6]; /* a, b, c, d, x, y (box centre to skeleton space) */
  /** Shapes: stroke (has_stroke, colour, width); vertices are the outline. */
  int has_stroke;
  float stroke_color[4];
  double stroke_width;
  /** 1 when `clip` is an inverse mask: draw this item only OUTSIDE the mask's polygon (stencil: pass where the mask
   * was not written). Same as ob_clip.inverse of that mask. Appended last so earlier fields keep their offsets. */
  int clip_inverse;
} ob_draw_item;

/** A slot's current state (after advance): attachment shown, tint and optional dark (two-colour) tint. */
typedef struct ob_slot_info {
  const char* name;
  const char* bone;       /* bone name */
  const char* attachment; /* attachment name, or NULL when the slot is empty */
  float color[4];
  int has_dark;
  float dark[3];
  ob_blend blend;
} ob_slot_info;

typedef struct ob_clip {
  const char* slot;
  const float* polygon; /* x,y pairs */
  int vertex_count;
  const uint16_t* indices;
  int index_count;
  /** 1 for an inverse mask (the attachment's `inverse`): its items are drawn only outside the polygon, else inside.
   * Appended last so earlier fields keep their offsets. */
  int inverse;
} ob_clip;

typedef struct ob_event {
  const char* name;
  const char* id;
  double time;
  double int_value;
  double float_value;
  const char* string_value;
  const char* animation; /* "" for listener/script events */
  const char* audio;     /* sound the event plays, or NULL */
} ob_event;

typedef struct ob_audio_command {
  ob_audio_type type;
  const char* id; /* playing instance id; stop/fade refer to it */
  /* play */
  const char* sound;
  const char* asset;
  const char* bus; /* NULL = master */
  double volume, rate, fade_in;
  int loop;
  const char* source;
  /* stop: fade-out seconds; fade: target volume (volume) over duration */
  double fade, duration;
  /* mix: 1 = `bus` (NULL = master) muted, 0 = unmuted. Appended last so older callers keep their layout. */
  int muted;
} ob_audio_command;

typedef struct ob_value {
  ob_value_type type;
  int b;
  double n;
  const char* s;
} ob_value;

typedef void (*ob_event_fn)(void* user, const ob_event* event);
typedef void (*ob_audio_fn)(void* user, const ob_audio_command* command);
typedef void (*ob_state_fn)(void* user, const char* layer, const char* from, const char* to);
typedef void (*ob_log_fn)(void* user, const char* message, int is_error);

/* ---------- Library ---------- */
OB_API int ob_api_version(void);
OB_API const char* ob_version(void);
/** Message of the last failure on this thread ("" if none). */
OB_API const char* ob_last_error(void);
/** 1 when built with the QuickJS script host. */
OB_API int ob_has_scripts(void);

/* ---------- Documents ---------- */
OB_API ob_document* ob_document_load_file(const char* path);
/** .obone JSON or .obonb binary bytes (copied). */
OB_API ob_document* ob_document_load_memory(const void* data, size_t size);
OB_API void ob_document_free(ob_document* doc);
OB_API void ob_document_size(const ob_document* doc, double* width, double* height, double* origin_x, double* origin_y);
OB_API int ob_document_animation_count(const ob_document* doc);
OB_API const char* ob_document_animation_name(const ob_document* doc, int index);
OB_API double ob_document_animation_duration(const ob_document* doc, int index);
/** Sound files of the document (for playing its audio commands): `src` is a data: URL or a path relative to the document. */
typedef struct ob_audio_asset {
  const char* id;
  const char* name;
  const char* src;
  double duration;
} ob_audio_asset;
/** A mixer bus: audio commands name their bus; its volume multiplies the command's volume. */
typedef struct ob_audio_bus {
  const char* id;
  const char* name;
  double volume;
  int muted;
} ob_audio_bus;
OB_API int ob_document_audio_asset_count(const ob_document* doc);
OB_API int ob_document_audio_asset(const ob_document* doc, int index, ob_audio_asset* out);
OB_API int ob_document_audio_bus_count(const ob_document* doc);
OB_API int ob_document_audio_bus(const ob_document* doc, int index, ob_audio_bus* out);
/**
 * Font files of the document. Text items name `family` in their CSS-like font list; for each family in order, use the
 * document font of that family (case-insensitive) whose weight is closest to the text's weight, else an installed font.
 * `src` is a data: URL or a path relative to the document; `style` is "normal" or "italic".
 */
typedef struct ob_font_asset {
  const char* id;
  const char* name;
  const char* family;
  const char* src;
  double weight;
  const char* style;
} ob_font_asset;
OB_API int ob_document_font_count(const ob_document* doc);
OB_API int ob_document_font(const ob_document* doc, int index, ob_font_asset* out);
/** Master volume (0 when the document's audio is muted, 1 when it has no audio settings). */
OB_API double ob_document_audio_master(const ob_document* doc);
OB_API int ob_document_skin_count(const ob_document* doc);
OB_API const char* ob_document_skin_name(const ob_document* doc, int index);
/** Skin sets (skins shown together as one; ob_instance_set_skin takes a set's name like a skin's). */
OB_API int ob_document_skin_set_count(const ob_document* doc);
OB_API const char* ob_document_skin_set_name(const ob_document* doc, int index);
OB_API int ob_document_state_machine_count(const ob_document* doc);
OB_API const char* ob_document_state_machine_name(const ob_document* doc, int index);
/** Number of inputs of a state machine, and each input's name/type (default value in *def). */
OB_API int ob_document_input_count(const ob_document* doc, int state_machine);
OB_API int ob_document_input(const ob_document* doc, int state_machine, int index, const char** name, ob_value* def, int* is_trigger);
/** Textures a renderer may need: atlas pages first, then images. */
OB_API int ob_document_texture_count(const ob_document* doc);
OB_API int ob_document_texture(const ob_document* doc, int index, ob_texture_info* out);
/** Texture filters and wraps (ob_texture_sampling.min / mag / wrap_x / wrap_y). */
typedef enum ob_texture_filter {
  OB_FILTER_NEAREST = 0, OB_FILTER_LINEAR = 1, OB_FILTER_MIPMAP = 2, OB_FILTER_MIPMAP_NEAREST_NEAREST = 3,
  OB_FILTER_MIPMAP_LINEAR_NEAREST = 4, OB_FILTER_MIPMAP_NEAREST_LINEAR = 5, OB_FILTER_MIPMAP_LINEAR_LINEAR = 6
} ob_texture_filter;
typedef enum ob_texture_wrap { OB_WRAP_CLAMP = 0, OB_WRAP_REPEAT = 1, OB_WRAP_MIRRORED_REPEAT = 2 } ob_texture_wrap;
/** How a renderer samples one texture. `nearest` = 1 when it should draw with hard pixel edges (no smoothing): the
 * one switch for renderers that only have smooth on/off. Atlas filters win for their pages, then the document's
 * textureFilter, then linear + clamp. */
typedef struct ob_texture_sampling {
  int min;      /* ob_texture_filter */
  int mag;      /* OB_FILTER_NEAREST or OB_FILTER_LINEAR */
  int mipmaps;  /* 1 when min uses mipmaps */
  int wrap_x, wrap_y; /* ob_texture_wrap */
  int nearest;
} ob_texture_sampling;
/**
 * Atlas per skin: the skin id of atlas page `index` (pages come first in ob_document_texture's order), or NULL for a
 * shared page (or when `index` is not a page). A page with a skin holds only images that skin uses.
 */
OB_API const char* ob_document_atlas_page_skin(const ob_document* doc, int index);
/**
 * The atlas pages a game needs to show these skins (names or ids; NULL entries, unknown names and the default skin add
 * nothing): every shared page and the pages of the given skins, in file order. Writes up to `capacity` texture indices
 * (ob_document_texture) to `out` (may be NULL) and returns the full count, or -1 on bad arguments.
 */
OB_API int ob_document_atlas_pages_for_skins(const ob_document* doc, const char* const* skins, int skin_count, int* out, int capacity);
/** Sampling of texture `index` (same order as ob_document_texture). */
OB_API int ob_document_texture_sampling(const ob_document* doc, int index, ob_texture_sampling* out);
/** 1 when the document's textureFilter is "nearest" (pixel art), else 0. */
OB_API int ob_document_texture_filter_nearest(const ob_document* doc);

/* ---------- Instances ---------- */
OB_API ob_instance* ob_instance_create(ob_document* doc, int flags);
OB_API void ob_instance_free(ob_instance* inst);
/** Set the skin, or a skin set (its skins shown together), by name or id; NULL or "" = none (default skin attachments only). */
OB_API int ob_instance_set_skin(ob_instance* inst, const char* skin);
/** Skeleton placement (applied to root bones). Defaults: 0, 0, 1, 1. */
OB_API void ob_instance_set_transform(ob_instance* inst, double x, double y, double scale_x, double scale_y);

/** Play an animation on a track (replaces a running state machine). Cross-fades over 0.2 s from what was playing. */
OB_API int ob_instance_play(ob_instance* inst, const char* animation, int loop, int track);
/** Queue an animation after the current one completes (or after `delay` seconds when > 0). */
OB_API int ob_instance_queue(ob_instance* inst, const char* animation, int loop, int track, double delay);
OB_API void ob_instance_clear_tracks(ob_instance* inst);
/** ob_instance_play with the fade length given: `mix` seconds (linear; 0 = cut), or the default (0.2 s) when < 0. */
OB_API int ob_instance_play_mix(ob_instance* inst, const char* animation, int loop, int track, double mix);
/**
 * Make the entry now on `track` additive (non-zero) or not: it adds its bones' change from the setup pose on top of
 * the tracks below instead of replacing their pose; other keys blend in by its alpha (docs/runtime-spec.md §6). Call it
 * right after ob_instance_play / ob_instance_play_mix. Returns 0 when the track is empty, else 1.
 */
OB_API int ob_instance_set_track_additive(ob_instance* inst, int track, int additive);
/** Set the weight (alpha, 0..1; default 1) of the entry now on `track`. Returns 0 when the track is empty, else 1. */
OB_API int ob_instance_set_track_alpha(ob_instance* inst, int track, double alpha);

/** Start a state machine by name or id (NULL = the first). */
OB_API int ob_instance_use_state_machine(ob_instance* inst, const char* name);
OB_API int ob_instance_set_bool(ob_instance* inst, const char* input, int value);
OB_API int ob_instance_set_number(ob_instance* inst, const char* input, double value);
OB_API int ob_instance_set_string(ob_instance* inst, const char* input, const char* value);
OB_API int ob_instance_fire(ob_instance* inst, const char* trigger);
/**
 * Mute (muted = 1), unmute (0) or toggle (-1) a sound bus by name or id, or the master with NULL / "master", e.g. from
 * music and sound-effect buttons outside the artboard. Emits an OB_AUDIO_MIX command like a mute-button listener.
 * Returns the new state (1 muted, 0 not), or -1 when there is no such bus.
 */
OB_API int ob_instance_set_bus_muted(ob_instance* inst, const char* bus, int muted);
/** Whether a bus (name or id; NULL / "master" = the master) is muted now: 1 / 0, or -1 when there is no such bus. */
OB_API int ob_instance_bus_muted(ob_instance* inst, const char* bus);
/** Current value of a state-machine input (strings valid until the next call on this instance). */
OB_API int ob_instance_get_input(ob_instance* inst, const char* input, ob_value* out);
/** Pointer event in skeleton space; processed by the next advance. */
OB_API int ob_instance_pointer(ob_instance* inst, ob_pointer_type type, double x, double y);
OB_API void ob_artboard_to_skeleton(const ob_document* doc, double px, double py, double* x, double* y);
/** Number of state-machine layers, and the active state of one ("exit", a state name, or NULL). */
OB_API int ob_instance_layer_count(const ob_instance* inst);
OB_API int ob_instance_active_state(const ob_instance* inst, int layer, const char** layer_name, const char** state_name);
/** Show fixed text (or a {template}) in a slot's text attachment; NULL restores the attachment's own text. */
OB_API int ob_instance_set_text(ob_instance* inst, const char* slot, const char* text);

/* ---------- Nested skeletons (docs/runtime-spec.md §7.6) ----------
 * `nested` is the nested skeleton's name or id. Each returns 0 on failure (see ob_last_error), else 1. */

/** Play another of the nested skeleton's animations (id, full name, or the name without the `nested/` prefix), or NULL
 *  to hold its setup pose. With `restart` non-zero its clock goes back to 0. */
OB_API int ob_instance_set_nested_animation(ob_instance* inst, const char* nested, const char* animation, int restart);
/** The nested skeleton's clock in seconds. */
OB_API int ob_instance_get_nested_time(const ob_instance* inst, const char* nested, double* out);
OB_API int ob_instance_set_nested_time(ob_instance* inst, const char* nested, double time);

/* ---------- Playback state (docs/runtime-spec.md §13) ----------
 * A snapshot of everything that moves while an instance plays (animation tracks or the state machine, physics,
 * particles, skin, placement) as JSON text, the same in every OpenBone runtime: save games, network sync, undo. */

/** The playback state as JSON (valid until the next call on this instance), or NULL on failure. */
OB_API const char* ob_instance_save_state(ob_instance* inst);
/**
 * Put back a playback state (from any runtime, for the same document) and pose the skeleton from it, without advancing.
 * A state machine snapshot starts that machine (its scripts start again); an animation snapshot stops any state
 * machine. No sounds are started. Returns 1, or 0 with ob_last_error() ("Not an OpenBone playback state", or
 * "... needs a newer runtime").
 */
OB_API int ob_instance_restore_state(ob_instance* inst, const char* json);
/** A new instance of the same document at exactly the same point of its playback (same flags; callbacks are not copied). */
OB_API ob_instance* ob_instance_clone(const ob_instance* inst);

/** Step time by dt seconds and pose the skeleton (fires callbacks). advance(0) poses without moving time. */
OB_API void ob_instance_advance(ob_instance* inst, double dt);

OB_API void ob_instance_set_event_callback(ob_instance* inst, ob_event_fn fn, void* user);
OB_API void ob_instance_set_audio_callback(ob_instance* inst, ob_audio_fn fn, void* user);
OB_API void ob_instance_set_state_callback(ob_instance* inst, ob_state_fn fn, void* user);
OB_API void ob_instance_set_log_callback(ob_instance* inst, ob_log_fn fn, void* user);

/* ---------- Pose and draw list ---------- */
OB_API int ob_instance_bone_count(const ob_instance* inst);
OB_API int ob_instance_bone(const ob_instance* inst, int index, ob_bone_info* out);
OB_API int ob_instance_find_bone(const ob_instance* inst, const char* name);
/** Slots in document (setup) order; strings valid until the instance changes. */
OB_API int ob_instance_slot_count(const ob_instance* inst);
OB_API int ob_instance_slot(const ob_instance* inst, int index, ob_slot_info* out);
/** Index of a slot by name or id, or -1. */
OB_API int ob_instance_find_slot(const ob_instance* inst, const char* name);
/** Alpha of the built-in soft particle sprite ("@openbone/particle-dot", 64 px) at distance r from its centre (0..1). */
OB_API double ob_particle_dot_alpha(double r);
/** Rebuild the draw list from the current pose; returns the item count. */
OB_API int ob_instance_update_draw_list(ob_instance* inst);
OB_API int ob_instance_draw_item(const ob_instance* inst, int index, ob_draw_item* out);
OB_API int ob_instance_clip_count(const ob_instance* inst);
OB_API int ob_instance_clip(const ob_instance* inst, int index, ob_clip* out);
/** Bounds of the drawn geometry and bones: min x, min y, max x, max y. */
OB_API void ob_instance_bounds(ob_instance* inst, double out[4]);

/* ---------- Bounding-box queries (docs/runtime-spec.md §8.10, like Spine's SkeletonBounds) ----------
 * An ob_bounds is a snapshot of an instance's active bounding boxes: every slot, in draw order, whose bone is active
 * and whose current attachment is a bounding box (a polygon, or a circle: see ob_bounds_box_circle). Take it with ob_bounds_update after advancing; it does not follow
 * the pose by itself. It keeps the document alive and does not reference the instance, so it may outlive it.
 * Box indices are 0..ob_bounds_count-1 in draw order; with no box every query returns nothing. */

/** One bounding box: names (valid while the ob_bounds lives), world polygon (valid until the next update). */
typedef struct ob_bounding_box {
  const char* slot;       /* slot name */
  const char* attachment; /* attachment name */
  const float* vertices;  /* x,y pairs, skeleton space */
  int vertex_count;
  double min_x, min_y, max_x, max_y;
} ob_bounding_box;

OB_API ob_bounds* ob_bounds_create(void);
OB_API void ob_bounds_free(ob_bounds* bounds);
/** Recompute from the instance's current pose; returns the box count (0 on failure, see ob_last_error). */
OB_API int ob_bounds_update(ob_bounds* bounds, const ob_instance* inst);
OB_API int ob_bounds_count(const ob_bounds* bounds);
OB_API int ob_bounds_box(const ob_bounds* bounds, int index, ob_bounding_box* out);
/** A bounding circle (its box has no vertices): writes world centre x, y and radius to `out` and returns 1; returns 0
 *  for a polygon box (or a bad index, see ob_last_error). */
OB_API int ob_bounds_box_circle(const ob_bounds* bounds, int index, double out[3]);
/** Overall AABB (min x, min y, max x, max y); returns 0 (and writes zeros) when there is no box. */
OB_API int ob_bounds_aabb(const ob_bounds* bounds, double out[4]);
/** 1 when the point is inside the overall AABB (edges included). */
OB_API int ob_bounds_aabb_contains_point(const ob_bounds* bounds, double x, double y);
/** 1 when the overall AABB overlaps the rectangle (edges included). */
OB_API int ob_bounds_aabb_intersects(const ob_bounds* bounds, double min_x, double min_y, double max_x, double max_y);
/** Index of the first box containing the point (even-odd rule), or -1. */
OB_API int ob_bounds_contains_point(const ob_bounds* bounds, double x, double y);
/** Every box containing the point: writes up to `capacity` indices to `out` (may be NULL) and returns the full count. */
OB_API int ob_bounds_contains_point_all(const ob_bounds* bounds, double x, double y, int* out, int capacity);
/** Index of the first box the segment touches (crosses an edge, or starts inside), or -1. */
OB_API int ob_bounds_intersects_segment(const ob_bounds* bounds, double x1, double y1, double x2, double y2);
/** Every box the segment touches; same out/capacity/return convention as ob_bounds_contains_point_all. */
OB_API int ob_bounds_intersects_segment_all(const ob_bounds* bounds, double x1, double y1, double x2, double y2, int* out, int capacity);
/** First overlapping pair between two snapshots (e.g. two characters): returns 1 and sets *mine / *theirs
 *  (either may be NULL), or 0 when none overlap. Mine is the outer loop, both in draw order. */
OB_API int ob_bounds_intersects_bounds(const ob_bounds* bounds, const ob_bounds* other, int* mine, int* theirs);

#ifdef __cplusplus
}
#endif

#endif /* OPENBONE_H */
