// The WebAssembly module (@openbone/wasm) is the C API as it is; this file only pins the struct layouts that
// packages/wasm/src/layout.ts reads from memory. If one of these fails, update both files together.
// SPDX-License-Identifier: MIT
#include <openbone.h>

#define AT(type, field, offset) static_assert(offsetof(type, field) == offset, #type "." #field)

AT(ob_draw_item, slot, 0); AT(ob_draw_item, attachment, 4); AT(ob_draw_item, kind, 8); AT(ob_draw_item, blend, 12);
AT(ob_draw_item, texture_id, 16); AT(ob_draw_item, texture_src, 20);
AT(ob_draw_item, texture_width, 24); AT(ob_draw_item, texture_height, 32);
AT(ob_draw_item, vertices, 40); AT(ob_draw_item, uvs, 44); AT(ob_draw_item, vertex_count, 48);
AT(ob_draw_item, indices, 52); AT(ob_draw_item, index_count, 56); AT(ob_draw_item, color, 60);
AT(ob_draw_item, has_dark, 76); AT(ob_draw_item, dark, 80); AT(ob_draw_item, colors, 92); AT(ob_draw_item, clip, 96);
AT(ob_draw_item, text, 100); AT(ob_draw_item, font, 104); AT(ob_draw_item, font_size, 112);
AT(ob_draw_item, font_weight, 120); AT(ob_draw_item, text_align, 128); AT(ob_draw_item, text_width, 136);
AT(ob_draw_item, text_height, 144); AT(ob_draw_item, text_fill, 152); AT(ob_draw_item, has_outline, 168);
AT(ob_draw_item, text_outline, 172); AT(ob_draw_item, outline_width, 192); AT(ob_draw_item, text_matrix, 200);
AT(ob_draw_item, has_stroke, 248); AT(ob_draw_item, stroke_color, 252); AT(ob_draw_item, stroke_width, 272);
static_assert(sizeof(ob_draw_item) <= 512, "scratch block in layout.ts");

AT(ob_clip, slot, 0); AT(ob_clip, polygon, 4); AT(ob_clip, vertex_count, 8); AT(ob_clip, indices, 12);
AT(ob_clip, index_count, 16); AT(ob_clip, inverse, 20);

AT(ob_event, name, 0); AT(ob_event, id, 4); AT(ob_event, time, 8); AT(ob_event, int_value, 16);
AT(ob_event, float_value, 24); AT(ob_event, string_value, 32); AT(ob_event, animation, 36); AT(ob_event, audio, 40);

AT(ob_audio_command, type, 0); AT(ob_audio_command, id, 4); AT(ob_audio_command, sound, 8);
AT(ob_audio_command, asset, 12); AT(ob_audio_command, bus, 16); AT(ob_audio_command, volume, 24);
AT(ob_audio_command, rate, 32); AT(ob_audio_command, fade_in, 40); AT(ob_audio_command, loop, 48);
AT(ob_audio_command, source, 52); AT(ob_audio_command, fade, 56); AT(ob_audio_command, duration, 64);
AT(ob_audio_command, muted, 72);

AT(ob_value, type, 0); AT(ob_value, b, 4); AT(ob_value, n, 8); AT(ob_value, s, 16);

AT(ob_bone_info, name, 0); AT(ob_bone_info, parent, 4); AT(ob_bone_info, length, 8); AT(ob_bone_info, a, 16);
AT(ob_bone_info, x, 48); AT(ob_bone_info, y, 56); AT(ob_bone_info, active, 64);
