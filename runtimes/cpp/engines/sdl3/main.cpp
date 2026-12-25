// SDL3 sample renderer for OpenBone: plays a document's first state machine (or an animation) and draws the runtime's
// draw list with SDL_RenderGeometry. Mouse input goes to the state machine. A port of the SDL2 sample
// (engines/sdl2) to SDL 3's API.
//
//   openbone_sdl3 file.obone [--animation name] [--skin name] [--font file.ttf]
//   openbone_sdl3 file.obone --frames 60 --out frame.bmp     (hidden window and GPU renderer, like a window draws;
//                                                            SDL's software renderer when there is no display)
//
// SDL's renderer has no stencil or shaders: clipping masks are cut on the CPU (ob::clipDrawItem) and two-colour tint is
// not applied (the Godot extension and the GLFW sample do both). Text is rasterised with stb_truetype
// (engines/common/openbone_text.hpp) in the document's fonts, then --font file.ttf, then a system font.
// Screen blending needs a renderer with custom blend modes (the GPU ones); SDL's software renderer draws it as additive.
//
// Sounds play through an SDL audio stream: WAV files (SDL_LoadWAV_IO, converted to float stereo at the stream's rate
// once with SDL_ConvertAudioSamples) mixed in the stream callback with per-voice gain (volume × bus × master),
// looping and rate (linear-interpolation resampling); fades are stepped every frame
// (engines/common/openbone_audio.hpp). Other formats are skipped with a message. --mute turns sound off; the audio
// commands are printed either way. Headless runs are silent.
// SPDX-License-Identifier: MIT
#include <SDL3/SDL.h>
#include <SDL3/SDL_main.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "openbone/runtime.hpp"
#include "openbone_assets.hpp"
#include "openbone_audio.hpp"

#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#include "stb_image.h"
#define STB_TRUETYPE_IMPLEMENTATION
#include "openbone_text.hpp"

namespace ob = openbone;

namespace {

struct Textures {
  SDL_Renderer* renderer;
  std::string documentPath;
  ob::text::Rasterizer texts;
  std::map<std::string, SDL_Texture*> cache;
  bool premultiplied = false;

  static void multiplyAlpha(uint8_t* px, int count) {
    for (int i = 0; i < count; i++, px += 4)
      for (int k = 0; k < 3; k++) px[k] = uint8_t((px[k] * px[3] + 127) / 255);
  }

  SDL_Texture* fromRgba(const uint8_t* px, int w, int h) {
    SDL_Texture* t = SDL_CreateTexture(renderer, SDL_PIXELFORMAT_RGBA32, SDL_TEXTUREACCESS_STATIC, w, h);
    if (!t) return nullptr;
    SDL_UpdateTexture(t, nullptr, px, w * 4);
    SDL_SetTextureBlendMode(t, SDL_BLENDMODE_BLEND);
    SDL_SetTextureScaleMode(t, SDL_SCALEMODE_LINEAR);  // smooth like the other renderers
    return t;
  }

  /**
   * `multiplied`: colour times alpha, which the screen and multiply blend modes need. `flat`: the picture's shape in
   * white, for outlines and glows (their two tint colours are the same, and SDL has no two-colour tint).
   */
  SDL_Texture* get(const ob::TextureRef& ref, bool multiplied = false, bool flat = false) {
    const std::string key = ref.id + (flat ? "\nflat" : "") + (multiplied ? "\nmultiplied" : "");
    auto it = cache.find(key);
    if (it != cache.end()) return it->second;
    SDL_Texture* tex = nullptr;
    if (ref.id == ob::PARTICLE_DOT_TEXTURE) {
      auto px = ob::assets::particleDot();
      if (multiplied) multiplyAlpha(px.data(), ob::PARTICLE_DOT_SIZE * ob::PARTICLE_DOT_SIZE);
      tex = fromRgba(px.data(), ob::PARTICLE_DOT_SIZE, ob::PARTICLE_DOT_SIZE);
    } else if (const ob::text::Image* text = texts.image(ref.id)) {
      auto px = text->rgba;
      if (multiplied) multiplyAlpha(px.data(), text->width * text->height);
      tex = fromRgba(px.data(), text->width, text->height);
    } else if (ref.src) {
      const auto bytes = ob::assets::readSource(*ref.src, documentPath);
      int w, h, n;
      if (unsigned char* px = bytes.empty() ? nullptr : stbi_load_from_memory(bytes.data(), (int)bytes.size(), &w, &h, &n, 4)) {
        if (flat)
          for (int i = 0; i < w * h; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = multiplied ? px[i * 4 + 3] : 255;
        else if (premultiplied && !multiplied)  // straight alpha for SDL's blend modes
          for (int i = 0; i < w * h; i++) {
            unsigned char* p = px + i * 4;
            if (p[3] && p[3] < 255)
              for (int k = 0; k < 3; k++) p[k] = (unsigned char)std::min(255, p[k] * 255 / p[3]);
          }
        // SDL's renderer filters and blends straight alpha: without this, the black of transparent pixels darkens
        // every edge (a dark rim around hair, faces and mouth frames).
        if (!flat && !multiplied) ob::assets::bleedTransparentEdges(px, w, h);
        else if (!flat && !premultiplied) multiplyAlpha(px, w * h);
        tex = fromRgba(px, w, h);
        stbi_image_free(px);
      }
    }
    cache[key] = tex;
    return tex;
  }

  /** Call once per frame: frees the pictures of text that is no longer shown. */
  void endFrame() {
    texts.endFrame([this](const std::string& id) {
      for (const char* suffix : {"", "\nmultiplied"}) {
        auto it = cache.find(id + suffix);
        if (it == cache.end()) continue;
        if (it->second) SDL_DestroyTexture(it->second);
        cache.erase(it);
      }
    });
  }

  ~Textures() {
    for (auto& t : cache)
      if (t.second) SDL_DestroyTexture(t.second);
  }
};

/** Screen: source + destination × (1 − source), for colours already multiplied by their alpha. */
SDL_BlendMode screenBlend() {
  return SDL_ComposeCustomBlendMode(SDL_BLENDFACTOR_ONE, SDL_BLENDFACTOR_ONE_MINUS_SRC_COLOR, SDL_BLENDOPERATION_ADD,
                                    SDL_BLENDFACTOR_ONE, SDL_BLENDFACTOR_ONE_MINUS_SRC_ALPHA, SDL_BLENDOPERATION_ADD);
}

SDL_BlendMode blendOf(ob::BlendMode b) {
  switch (b) {
    case ob::BlendMode::Additive:
    case ob::BlendMode::Screen: return SDL_BLENDMODE_ADD;  // renderers without custom blend modes (see draw)
    case ob::BlendMode::Multiply: return SDL_BLENDMODE_MUL;
    default: return SDL_BLENDMODE_BLEND;
  }
}

/** Draw the instance with the skeleton origin at (ox, oy) in window pixels, y up. */
void draw(SDL_Renderer* r, Textures& textures, const ob::Instance& inst, float ox, float oy, float scale) {
  ob::DrawList list = inst.drawList();
  ob::expandStrokes(list);
  std::vector<SDL_Vertex> verts;
  std::vector<int> indices;
  auto ch = [](double x) { return float(x <= 0 ? 0 : x >= 1 ? 1 : x); };
  ob::DrawItem cut, text;
  static bool screenOk = true;  // false once the renderer turns the custom blend mode down
  for (const ob::DrawItem& source : list.items) {
    if (source.text && !textures.texts.convert(source, scale, text)) continue;
    const ob::DrawItem& item = source.text ? text : source;
    // Clipping masks: no stencil here, so the item's triangles are cut to the mask on the CPU.
    if (item.clip >= 0 && item.clip < (int)list.clips.size() && !ob::clipDrawItem(item, list.clips[item.clip], cut)) continue;
    const ob::DrawItem& it = item.clip >= 0 && item.clip < (int)list.clips.size() ? cut : item;
    const bool flat = !source.text && it.dark && std::equal(it.dark->begin(), it.dark->begin() + 3, it.color.begin());
    SDL_Texture* tex = nullptr;
    bool screen = it.blend == ob::BlendMode::Screen && screenOk;
    if (screen && it.texture) {
      tex = textures.get(*it.texture, true, flat);
      if (tex && !SDL_SetTextureBlendMode(tex, screenBlend())) screen = screenOk = false;
    }
    // SDL's multiply is destination × source + destination × (1 − alpha): right only for colours times alpha too.
    const bool multiplied = screen || it.blend == ob::BlendMode::Multiply;
    if (!screen) tex = it.texture ? textures.get(*it.texture, multiplied, flat) : nullptr;
    const size_t n = it.vertices.size() / 2;
    verts.resize(n);
    for (size_t i = 0; i < n; i++) {
      SDL_Vertex& v = verts[i];
      v.position = {ox + it.vertices[i * 2] * scale, oy - it.vertices[i * 2 + 1] * scale};
      v.tex_coord = {i * 2 + 1 < it.uvs.size() ? it.uvs[i * 2] : 0.f, i * 2 + 1 < it.uvs.size() ? it.uvs[i * 2 + 1] : 0.f};
      const float* c = i * 4 + 3 < it.colors.size() ? &it.colors[i * 4] : nullptr;  // particles, mesh vertex colours
      v.color = c ? SDL_FColor{ch(c[0]), ch(c[1]), ch(c[2]), ch(c[3])} : SDL_FColor{ch(it.color[0]), ch(it.color[1]), ch(it.color[2]), ch(it.color[3])};
    }
    indices.assign(it.indices.begin(), it.indices.end());
    if (multiplied)
      for (SDL_Vertex& v : verts) {
        v.color.r = v.color.r * v.color.a;
        v.color.g = v.color.g * v.color.a;
        v.color.b = v.color.b * v.color.a;
      }
    if (tex) SDL_SetTextureBlendMode(tex, screen ? screenBlend() : blendOf(it.blend));
    else SDL_SetRenderDrawBlendMode(r, screen ? screenBlend() : blendOf(it.blend));
    SDL_RenderGeometry(r, tex, verts.data(), (int)verts.size(), indices.data(), (int)indices.size());
  }
  textures.endFrame();
}

/** A small software mixer feeding an SDL audio stream: the Output of the shared ob::audio::Mixer. */
class SdlAudio : public ob::audio::Output {
 public:
  explicit SdlAudio(std::string documentPath) : documentPath_(std::move(documentPath)) {}
  ~SdlAudio() override { close(); }

  /** Open the default playback device with a float stereo stream (SDL converts to what the hardware wants). */
  bool open() {
    spec_.format = SDL_AUDIO_F32;
    spec_.channels = 2;
    spec_.freq = 48000;
    stream_ = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec_, &SdlAudio::callback, this);
    if (!stream_) {
      std::fprintf(stderr, "no audio device (%s): sounds are off\n", SDL_GetError());
      return false;
    }
    SDL_ResumeAudioStreamDevice(stream_);
    return true;
  }

  void close() {
    if (stream_) SDL_DestroyAudioStream(stream_);  // also closes the device and stops the callback
    stream_ = nullptr;
    voices_.clear();
  }

  bool start(int voice, const ob::AudioAsset& asset, double gain, double rate, bool loop) override {
    std::shared_ptr<const Clip> c = clip(asset);
    if (!c || c->frames() == 0) return false;
    Voice v;
    v.clip = std::move(c);
    v.rate = rate;
    v.gain = v.current = float(gain);
    v.loop = loop;
    SDL_LockAudioStream(stream_);
    voices_[voice] = std::move(v);
    SDL_UnlockAudioStream(stream_);
    return true;
  }

  void setGain(int voice, double gain) override {
    SDL_LockAudioStream(stream_);
    auto it = voices_.find(voice);
    if (it != voices_.end()) it->second.gain = float(gain);
    SDL_UnlockAudioStream(stream_);
  }

  void stop(int voice) override {
    SDL_LockAudioStream(stream_);
    voices_.erase(voice);
    SDL_UnlockAudioStream(stream_);
  }

  /** Release voices that played to their end and tell the mixer. */
  void poll(ob::audio::Mixer& mixer) {
    std::vector<int> done;
    SDL_LockAudioStream(stream_);
    for (auto it = voices_.begin(); it != voices_.end();) {
      if (it->second.done) {
        done.push_back(it->first);
        it = voices_.erase(it);
      } else ++it;
    }
    SDL_UnlockAudioStream(stream_);
    for (int v : done) mixer.voiceFinished(v);
  }

 private:
  /** Interleaved stereo float samples at the stream rate. */
  struct Clip {
    std::vector<float> samples;
    size_t frames() const { return samples.size() / 2; }
  };
  struct Voice {
    std::shared_ptr<const Clip> clip;
    double pos = 0, rate = 1;
    float gain = 0, current = 0;  // target (main thread) and the gain the callback reached
    bool loop = false, done = false;
  };

  std::shared_ptr<const Clip> clip(const ob::AudioAsset& asset) {
    auto found = clips_.find(asset.id);
    if (found != clips_.end()) return found->second;
    std::shared_ptr<Clip> c;
    const auto bytes = ob::assets::readSource(asset.src, documentPath_);
    SDL_AudioSpec wav{};
    Uint8* buf = nullptr;
    Uint32 len = 0;
    SDL_IOStream* io = bytes.empty() ? nullptr : SDL_IOFromConstMem(bytes.data(), bytes.size());
    if (!io || !SDL_LoadWAV_IO(io, true, &wav, &buf, &len)) {
      std::fprintf(stderr, "sound \"%s\" skipped: the SDL3 sample plays WAV files only (%s)\n", asset.name.c_str(),
                   bytes.empty() ? "cannot read it" : SDL_GetError());
    } else {
      Uint8* converted = nullptr;
      int out = 0;
      if (SDL_ConvertAudioSamples(&wav, buf, (int)len, &spec_, &converted, &out)) {
        c = std::make_shared<Clip>();
        c->samples.resize(size_t(out) / sizeof(float));
        std::memcpy(c->samples.data(), converted, c->samples.size() * sizeof(float));
        SDL_free(converted);
      } else {
        std::fprintf(stderr, "sound \"%s\" skipped: %s\n", asset.name.c_str(), SDL_GetError());
      }
      SDL_free(buf);
    }
    clips_[asset.id] = c;
    return c;
  }

  /** SDL asks for `additional` more bytes; mix that many and queue them. Runs with the stream locked. */
  static void SDLCALL callback(void* user, SDL_AudioStream* stream, int additional, int /*total*/) {
    auto* self = static_cast<SdlAudio*>(user);
    const int n = additional / int(sizeof(float) * 2);
    if (n <= 0) return;
    std::vector<float>& out = self->mix_;
    out.assign(size_t(n) * 2, 0.f);
    for (auto& [id, v] : self->voices_) {
      if (v.done) continue;
      const float* s = v.clip->samples.data();
      const size_t frames = v.clip->frames();
      const float g0 = v.current, g1 = v.gain;  // ramp across the buffer: no clicks when the gain steps
      for (int i = 0; i < n; i++) {
        const size_t a = size_t(v.pos);
        const size_t b = a + 1 < frames ? a + 1 : v.loop ? 0 : a;
        const float t = float(v.pos - double(a)), g = g0 + (g1 - g0) * float(i + 1) / float(n);
        out[i * 2] += (s[a * 2] + (s[b * 2] - s[a * 2]) * t) * g;
        out[i * 2 + 1] += (s[a * 2 + 1] + (s[b * 2 + 1] - s[a * 2 + 1]) * t) * g;
        v.pos += v.rate;
        if (v.pos >= double(frames)) {
          if (!v.loop) {
            v.done = true;
            break;
          }
          v.pos = std::fmod(v.pos, double(frames));
        }
      }
      v.current = g1;
    }
    for (float& x : out) x = std::clamp(x, -1.f, 1.f);
    SDL_PutAudioStreamData(stream, out.data(), int(out.size() * sizeof(float)));
  }

  std::string documentPath_;
  SDL_AudioStream* stream_ = nullptr;
  SDL_AudioSpec spec_{};
  std::map<std::string, std::shared_ptr<const Clip>> clips_;  // null = cannot be played
  std::map<int, Voice> voices_;                               // shared with the callback: lock the stream
  std::vector<float> mix_;                                    // the callback's buffer, reused
};

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "usage: %s file.obone [--animation name] [--skin name] [--font file.ttf] [--mute] [--frames n --out frame.bmp]\n", argv[0]);
    return 2;
  }
  std::string path = argv[1], animation, skin, font, out;
  int frames = 0;
  bool mute = false;
  for (int i = 2; i < argc; i++) {
    const std::string k = argv[i];
    if (k == "--mute") mute = true;
    else if (i + 1 >= argc) break;
    else if (k == "--animation") animation = argv[++i];
    else if (k == "--skin") skin = argv[++i];
    else if (k == "--font") font = argv[++i];
    else if (k == "--frames") frames = std::atoi(argv[++i]);
    else if (k == "--out") out = argv[++i];
  }
  std::shared_ptr<const ob::Document> doc;
  try {
    doc = ob::loadFile(path);
  } catch (const std::exception& e) {
    std::fprintf(stderr, "%s\n", e.what());
    return 1;
  }
  const bool headless = !out.empty();
  // Declared before the instance so they outlive its audio callback.
  SdlAudio audioOut(path);
  std::unique_ptr<ob::audio::Mixer> audio;
  if (!headless && !mute) {
    if (!SDL_InitSubSystem(SDL_INIT_AUDIO)) std::fprintf(stderr, "SDL audio: %s (sounds are off)\n", SDL_GetError());
    else if (audioOut.open()) audio = std::make_unique<ob::audio::Mixer>(doc, audioOut);
  }
  ob::Instance inst(doc, ob::createQuickJsHost());
  if (!skin.empty()) inst.skeleton->setSkin(skin);
  if (animation.empty() && !doc->stateMachines.empty()) inst.useStateMachine();
  else if (!doc->animations.empty()) inst.play(animation.empty() ? doc->animations[0].name : animation);
  inst.onEvent = [](const ob::FiredEvent& e) { std::printf("event %s t=%.3f\n", e.name.c_str(), e.time); };
  inst.onAudio = [&](const ob::AudioCommand& c) {
    if (c.type == ob::AudioCommand::Type::Play) std::printf("audio play %s (%s)\n", c.sound.c_str(), c.source.c_str());
    if (audio) audio->handle(c);
  };
  inst.advance(0);

  const int W = doc->width > 0 ? (int)doc->width : 800, H = doc->height > 0 ? (int)doc->height : 600;
  const float ox = (float)doc->originX, oy = (float)doc->originY;
  // --out renders like a window does (GPU renderer, filtered textures) in a hidden window when there is a display,
  // and falls back to SDL's software renderer when there is none.
  const bool video = SDL_Init(SDL_INIT_VIDEO);
  if (!video && (!headless || !SDL_Init(0))) {
    std::fprintf(stderr, "SDL_Init: %s\n", SDL_GetError());
    return 1;
  }
  SDL_Window* window = nullptr;
  SDL_Surface* surface = nullptr;
  SDL_Renderer* renderer = nullptr;
  if (headless) {
    if (video && (window = SDL_CreateWindow("OpenBone", W, H, SDL_WINDOW_HIDDEN))) renderer = SDL_CreateRenderer(window, nullptr);
    if (!renderer) {
      if (window) SDL_DestroyWindow(window), window = nullptr;
      surface = SDL_CreateSurface(W, H, SDL_PIXELFORMAT_ARGB8888);
      renderer = surface ? SDL_CreateSoftwareRenderer(surface) : nullptr;
    }
  } else {
    window = SDL_CreateWindow(("OpenBone — " + doc->name).c_str(), W, H, SDL_WINDOW_RESIZABLE);
    renderer = window ? SDL_CreateRenderer(window, nullptr) : nullptr;
    if (renderer) SDL_SetRenderVSync(renderer, 1);
  }
  if (!renderer) {
    std::fprintf(stderr, "renderer: %s\n", SDL_GetError());
    return 1;
  }
  Textures textures{renderer, path, ob::text::Rasterizer(*doc, path, font)};
  textures.premultiplied = doc->atlas && doc->atlas->premultipliedAlpha;

  auto frame = [&] {
    SDL_SetRenderDrawColor(renderer, 40, 44, 52, 255);
    SDL_RenderClear(renderer);
    draw(renderer, textures, inst, ox, oy, 1);
  };

  if (headless) {
    for (int i = 0; i < frames; i++) inst.advance(1.0 / 60);
    frame();
    SDL_Surface* shot = SDL_RenderReadPixels(renderer, nullptr);  // flushes the batched draws first
    const bool ok = shot && SDL_SaveBMP(shot, out.c_str());
    if (!ok) std::fprintf(stderr, "%s\n", SDL_GetError());
    std::printf("%s %d items -> %s\n", ok ? "wrote" : "failed", (int)inst.drawList().items.size(), out.c_str());
    if (shot) SDL_DestroySurface(shot);
    SDL_DestroyRenderer(renderer);
    if (window) SDL_DestroyWindow(window);
    if (surface) SDL_DestroySurface(surface);
    SDL_Quit();
    return ok ? 0 : 1;
  }

  Uint64 last = SDL_GetPerformanceCounter();
  for (bool running = true; running;) {
    SDL_Event e;
    while (SDL_PollEvent(&e)) {
      if (e.type == SDL_EVENT_QUIT) running = false;
      else if (e.type == SDL_EVENT_MOUSE_BUTTON_DOWN || e.type == SDL_EVENT_MOUSE_BUTTON_UP || e.type == SDL_EVENT_MOUSE_MOTION) {
        // Window coordinates; the renderer has no logical size, so they match the drawing's pixels.
        float mx = e.type == SDL_EVENT_MOUSE_MOTION ? e.motion.x : e.button.x, my = e.type == SDL_EVENT_MOUSE_MOTION ? e.motion.y : e.button.y;
        SDL_RenderCoordinatesFromWindow(renderer, mx, my, &mx, &my);
        const ob::PointerEvent t = e.type == SDL_EVENT_MOUSE_BUTTON_DOWN ? ob::PointerEvent::Down
                                 : e.type == SDL_EVENT_MOUSE_BUTTON_UP   ? ob::PointerEvent::Up
                                                                         : ob::PointerEvent::Move;
        inst.pointer(t, mx - ox, oy - my);
      }
    }
    const Uint64 now = SDL_GetPerformanceCounter();
    const double dt = double(now - last) / SDL_GetPerformanceFrequency();
    last = now;
    inst.advance(dt);
    if (audio) {
      audio->update(dt);
      audioOut.poll(*audio);
    }
    frame();
    SDL_RenderPresent(renderer);
  }
  if (audio) audio->stopAll();
  audioOut.close();
  SDL_DestroyRenderer(renderer);
  SDL_DestroyWindow(window);
  SDL_Quit();
  return 0;
}
