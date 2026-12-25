import type { AudioCommand, FiredEvent, RenderItem } from "@openbone/runtime";
import type { NativeModule } from "../native/openbone.mjs";

// Byte offsets of the C API's structs on wasm32, pinned by static_asserts in runtimes/cpp/wasm/module.cpp: change both
// together.

const BLENDS = ["normal", "additive", "multiply", "screen"] as const;
const ALIGNS = ["left", "center", "right"] as const;

type Rgba = [number, number, number, number];

/** Reads C structs. Always goes through `m.HEAP*`: those views are replaced when the memory grows. */
export class Reader {
  constructor(public m: NativeModule) {}

  i32 = (p: number) => this.m.HEAP32[p >> 2];
  f64 = (p: number) => this.m.HEAPF64[p >> 3];
  str = (p: number) => (this.i32(p) ? this.m.UTF8ToString(this.i32(p)) : null);
  floats(p: number, n: number): Float32Array {
    const at = this.i32(p) >> 2;
    return this.m.HEAPF32.subarray(at, at + n);
  }
  shorts(p: number, n: number): Uint16Array {
    const at = this.i32(p) >> 1;
    return this.m.HEAPU16.subarray(at, at + n);
  }
  rgba(p: number): Rgba {
    const f = this.m.HEAPF32;
    const i = p >> 2;
    return [f[i], f[i + 1], f[i + 2], f[i + 3]];
  }
}

export function readClip(r: Reader, p: number): NonNullable<RenderItem["clip"]> {
  return { polygon: r.floats(p + 4, r.i32(p + 8) * 2), indices: r.shorts(p + 12, r.i32(p + 16)), inverse: r.i32(p + 20) !== 0 };
}

/**
 * `name(ptr, key)` decodes a string and may cache it by `key`, the address of something that lives as long as the
 * document. Slot and attachment names do themselves; a texture's id is copied into each draw list, but its src is not.
 */
export function readItem(r: Reader, p: number, name: (ptr: number, key?: number) => string, slot: (name: string) => RenderItem["slot"], clips: NonNullable<RenderItem["clip"]>[]): RenderItem {
  const n = r.i32(p + 48);
  const vertices = r.floats(p + 40, n * 2);
  const texture = r.i32(p + 16);
  const item: RenderItem = {
    slot: slot(name(r.i32(p))),
    attachment: { name: name(r.i32(p + 4)) },
    texture: texture ? { id: name(texture, r.i32(p + 20)), width: r.f64(p + 24), height: r.f64(p + 32) } : null,
    vertices,
    uvs: r.floats(p + 44, n * 2),
    indices: r.shorts(p + 52, r.i32(p + 56)),
    color: r.rgba(p + 60),
    blend: BLENDS[r.i32(p + 12)],
  };
  if (r.i32(p + 76)) {
    const [red, green, blue] = r.rgba(p + 80);
    item.dark = [red, green, blue, 1];
  }
  if (r.i32(p + 92)) item.colors = r.floats(p + 92, n * 4);
  const clip = r.i32(p + 96);
  if (clip >= 0) item.clip = clips[clip];
  if (r.i32(p + 100)) {
    const m = (i: number) => r.f64(p + 200 + i * 8);
    item.text = {
      content: r.str(p + 100)!,
      font: r.str(p + 104) ?? "",
      size: r.f64(p + 112),
      weight: r.f64(p + 120),
      align: ALIGNS[r.i32(p + 128)],
      width: r.f64(p + 136),
      height: r.f64(p + 144),
      fill: r.rgba(p + 152),
      outline: r.i32(p + 168) ? r.rgba(p + 172) : null,
      outlineWidth: r.f64(p + 192),
      matrix: { a: m(0), b: m(1), c: m(2), d: m(3), x: m(4), y: m(5) },
    };
  }
  if (r.i32(p + 248)) item.stroke = { color: r.rgba(p + 252), width: r.f64(p + 272), outline: vertices };
  return item;
}

export function readEvent(r: Reader, p: number): FiredEvent {
  const audio = r.str(p + 40);
  return {
    name: r.str(p) ?? "",
    id: r.str(p + 4) ?? "",
    time: r.f64(p + 8),
    int: r.f64(p + 16),
    float: r.f64(p + 24),
    string: r.str(p + 32) ?? "",
    animation: r.str(p + 36) ?? "",
    ...(audio !== null ? { audio } : {}),
  };
}

export function readAudio(r: Reader, p: number): AudioCommand {
  const id = r.str(p + 4) ?? "";
  switch (r.i32(p)) {
    case 1:
      return { type: "stop", id, fade: r.f64(p + 56) };
    case 2:
      return { type: "fade", id, volume: r.f64(p + 24), duration: r.f64(p + 64) };
    case 3:
      return { type: "mix", bus: r.str(p + 16), muted: r.i32(p + 72) !== 0 };
    default:
      return {
        type: "play",
        id,
        sound: r.str(p + 8) ?? "",
        asset: r.str(p + 12) ?? "",
        bus: r.str(p + 16),
        volume: r.f64(p + 24),
        rate: r.f64(p + 32),
        loop: r.i32(p + 48) !== 0,
        fadeIn: r.f64(p + 40),
        source: r.str(p + 52) ?? "",
      };
  }
}
