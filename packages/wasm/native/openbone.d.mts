/** The Emscripten module built by ../build-native.mjs: the C API (runtimes/cpp/include/openbone.h) plus memory helpers. */
export interface NativeModule {
  HEAPU8: Uint8Array;
  HEAPU16: Uint16Array;
  HEAP32: Int32Array;
  HEAPF32: Float32Array;
  HEAPF64: Float64Array;
  UTF8ToString(ptr: number): string;
  stringToNewUTF8(s: string): number;
  addFunction(fn: (...args: number[]) => void, signature: string): number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  /** Every C API function, with a leading underscore. */
  [fn: `_ob_${string}`]: (...args: number[]) => number;
}
export interface ModuleOptions {
  locateFile?: (file: string, folder: string) => string;
  wasmBinary?: ArrayBuffer | Uint8Array;
}
export default function createOpenBone(options?: ModuleOptions): Promise<NativeModule>;
