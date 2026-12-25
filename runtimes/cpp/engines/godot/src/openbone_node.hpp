// OpenBone GDExtension: an OpenBoneSprite node (Node2D) that loads a .obone/.obonb document, plays animations or a
// state machine, forwards pointer input, and draws the runtime's draw list with RenderingServer canvas items.
// SPDX-License-Identifier: MIT
#pragma once

#include <godot_cpp/classes/font.hpp>
#include <godot_cpp/classes/input_event.hpp>
#include <godot_cpp/classes/audio_stream.hpp>
#include <godot_cpp/classes/audio_stream_player.hpp>
#include <godot_cpp/classes/node2d.hpp>
#include <godot_cpp/classes/texture2d.hpp>
#include <godot_cpp/variant/rid.hpp>

#include <map>
#include <memory>
#include <tuple>
#include <unordered_map>
#include <vector>

#include "openbone/runtime.hpp"

namespace godot {

class OpenBoneSprite : public Node2D {
  GDCLASS(OpenBoneSprite, Node2D)

 public:
  OpenBoneSprite();
  ~OpenBoneSprite() override;

  void _ready() override;
  void _exit_tree() override;
  void _process(double delta) override;
  void _unhandled_input(const Ref<InputEvent>& event) override;

  // Properties
  void set_document(const String& path);
  String get_document() const { return document_path; }
  void set_animation(const String& name);
  String get_animation() const { return animation; }
  void set_state_machine(const String& name);
  String get_state_machine() const { return state_machine; }
  void set_skin(const String& name);
  String get_skin() const { return skin; }
  // Root motion: move this node by the translation the animations key on a bone, and hold that bone in place.
  void set_root_motion(bool v);
  bool get_root_motion() const { return root_motion; }
  void set_root_motion_bone(const String& v);
  String get_root_motion_bone() const { return root_motion_bone; }
  void set_root_motion_x(bool v);
  bool get_root_motion_x() const { return root_motion_x; }
  void set_root_motion_y(bool v);
  bool get_root_motion_y() const { return root_motion_y; }
  void set_root_motion_moves_node(bool v) { root_motion_moves_node = v; }
  bool get_root_motion_moves_node() const { return root_motion_moves_node; }
  void set_looping(bool v) { looping = v; }
  bool get_looping() const { return looping; }
  void set_playing(bool v) { playing = v; }
  bool is_playing() const { return playing; }
  void set_speed(double v) { speed = v; }
  double get_speed() const { return speed; }
  void set_scripts_enabled(bool v) { scripts_enabled = v; }
  bool get_scripts_enabled() const { return scripts_enabled; }
  void set_handle_input(bool v) { handle_input = v; }
  bool get_handle_input() const { return handle_input; }
  /** Play the document's sounds through AudioStreamPlayer children (on by default; the audio_command signal fires either way). */
  void set_audio_enabled(bool v);
  bool get_audio_enabled() const { return audio_enabled; }
  void set_audio_bus(const String& v) { audio_bus = v; }
  String get_audio_bus() const { return audio_bus; }
  void stop_all_audio();

  // Methods
  bool load(const String& path);
  bool is_loaded() const { return instance != nullptr; }
  bool play(const String& name, bool loop = true, int track = 0);
  bool queue(const String& name, bool loop = true, int track = 0, double delay = 0);
  /** Make what plays on `track` additive (adds its pose on top of the tracks below; spec §6) or not. */
  bool set_track_additive(int track, bool additive);
  /** Weight (alpha, 0..1) of what plays on `track`. */
  bool set_track_alpha(int track, double alpha);
  bool use_state_machine(const String& name);
  bool set_input(const String& name, const Variant& value);
  bool fire(const String& name);
  Variant get_input(const String& name) const;
  String get_active_state(int layer = 0) const;
  void pointer(int type, const Vector2& skeleton_position);
  void advance(double delta);
  PackedStringArray get_animations() const;
  PackedStringArray get_state_machines() const;
  PackedStringArray get_skins() const;
  Transform2D get_bone_transform(const String& bone) const;
  Array get_draw_items() const;
  Rect2 get_bounds() const;
  bool set_text(const String& slot, const String& text);
  /** The Font text items with this CSS-like family list and weight draw with (document fonts first, see font_for). */
  Ref<Font> get_text_font(const String& families, double weight = 400);
  /** The CanvasItem texture filter this node draws an image or atlas page with (DEFAULT = this node's own texture_filter). */
  int get_texture_sampling_filter(const String& texture) const;

 protected:
  static void _bind_methods();

 private:
  String document_path, animation, state_machine, skin;
  bool root_motion = false, root_motion_x = true, root_motion_y = false, root_motion_moves_node = true;
  String root_motion_bone;
  void set_up_root_motion();
  void apply_root_motion();
  bool looping = true, playing = true, scripts_enabled = true, handle_input = true, audio_enabled = true;
  String audio_bus = "Master";
  std::unordered_map<std::string, Ref<AudioStream>> streams;           // by audio asset id
  std::unordered_map<std::string, AudioStreamPlayer*> voices;           // by play id
  std::unordered_map<std::string, bool> mutes;                          // setMute overrides: bus id, "" = master
  bool is_muted(const std::optional<std::string>& bus) const;
  void handle_audio(const openbone::AudioCommand& c);
  Ref<AudioStream> stream_for(const std::string& asset_id);
  double bus_gain(const std::optional<std::string>& bus) const;
  void _on_voice_finished(const String& id);
  double speed = 1;
  std::shared_ptr<const openbone::Document> doc;
  std::unique_ptr<openbone::Instance> instance;
  std::unordered_map<std::string, Ref<Texture2D>> textures;
  std::unordered_map<std::string, Ref<Font>> fonts;                     // by CSS family list + weight
  std::unordered_map<std::string, Ref<Font>> font_files;                // document fonts by asset id (null = failed)
  Ref<Font> font_for(const std::string& families, double weight);
  Ref<Font> document_font(const openbone::FontAsset& asset);
  std::unordered_map<std::string, bool> premultiplied;
  std::vector<RID> items;  // pooled canvas items (children of this node's canvas item)
  std::map<std::tuple<int, bool, float, float, float, bool, bool>, RID> materials;
  std::map<std::string, RID> shaders;
  bool dirty = true;

  void start();
  void redraw();
  RID canvas_item(size_t index);
  RID material_for(openbone::BlendMode blend, const std::optional<openbone::RGBA>& dark, bool pma, bool screen_cut);
  Ref<Texture2D> texture_for(const std::string& id, const std::string& src, bool page);
  Ref<Image> with_mipmaps(const Ref<Image>& img, const std::string& id) const;
  void apply_sampling(RID ci, const std::string& texture);
  void free_resources();
};

}  // namespace godot
