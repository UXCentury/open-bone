/**
 * Phaser 4 WebGL path. Phaser 4 replaced pipelines with render nodes: OpenBone's triangles go through
 * `OpenBoneBatchHandler`, a BatchHandlerQuad render node that batches single triangles with a light and a dark
 * colour per vertex (the two-colour tint), multi-textured like Phaser's own sprites. Blend modes and clipping
 * stencils are DrawingContext state, so nothing here calls `gl` directly.
 *
 * Works on Phaser 4.0 to 4.3: the node brings its own vertex layout and shaders, and only relies on
 * BatchHandlerQuad's batching and the GetTexture / TexCount shader additions, which 4.0 already has.
 */
import type { ClipRegion } from "@openbone/runtime";
import * as Phaser from "phaser";
import { type Affine, type RenderSource, blendModes, packDark, packTint, projector } from "./common.ts";

/** Name the two-colour batch node is registered under in the renderer's RenderNodeManager. */
export const RENDER_NODE = "OpenBoneBatchHandler";

const VERT = `#pragma phaserTemplate(shaderName)
#pragma phaserTemplate(extensions)
#pragma phaserTemplate(features)
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
#pragma phaserTemplate(vertexDefine)
uniform mat4 uProjectionMatrix;
uniform vec2 uResolution;
attribute vec2 inPosition;
attribute vec2 inTexCoord;
attribute float inTexDatum;
attribute vec4 inTint;
attribute vec4 inDark;
varying vec2 outTexCoord;
varying float outTexUnit;
varying vec4 outTint;
varying vec4 outDark;
#pragma phaserTemplate(outVariables)
#pragma phaserTemplate(vertexHeader)
void main () {
  gl_Position = uProjectionMatrix * vec4(inPosition, 1.0, 1.0);
  outTexCoord = inTexCoord;
  outTexUnit = inTexDatum;
  outTint = inTint;
  outDark = inDark;
  #pragma phaserTemplate(vertexProcess)
}`;

const FRAG = `#pragma phaserTemplate(shaderName)
#pragma phaserTemplate(extensions)
#pragma phaserTemplate(features)
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
#pragma phaserTemplate(fragmentDefine)
uniform vec2 uResolution;
varying vec2 outTexCoord;
varying float outTexUnit;
varying vec4 outTint;
varying vec4 outDark;
// Read by Phaser's GetTexture addition. Phaser 4.0 compares it with each unit exactly, which an interpolated
// varying need not match, so it is rounded here first.
float outTexDatum;
#pragma phaserTemplate(outVariables)
#pragma phaserTemplate(fragmentHeader)
void main () {
  outTexDatum = floor(outTexUnit + 0.5);
  #pragma phaserTemplate(fragmentProcess)
  gl_FragColor = fragColor;
}`;

/**
 * render-webgl's tint on the premultiplied texel, after Phaser's GetTexture addition has sampled it: light × rgb,
 * or with a dark colour (its alpha byte set) dark × (a - rgb) + light × rgb; then everything × light alpha.
 * Colours are packed like Phaser's tint (0xAARRGGBB little-endian), hence .bgr.
 */
const TINT = {
  name: "OpenBoneTwoColorTint",
  additions: {
    fragmentProcess:
      "fragColor = vec4(mix(outTint.bgr * fragColor.rgb, outDark.bgr * (fragColor.a - fragColor.rgb) + outTint.bgr * fragColor.rgb, outDark.a) * outTint.a, fragColor.a * outTint.a);",
  },
  tags: ["TINT"],
};

/** A Phaser 4 DrawingContext, as far as it is used here. */
export interface DrawingContextLike {
  camera: Phaser.Cameras.Scene2D.Camera;
  useCanvas: boolean;
  blendMode: number;
  alphaStrategy?: unknown;
  /** WebGL state applied when the context draws. Phaser 4.0 has no `stencil` / `colorWritemask` here. */
  state: { stencil?: unknown; colorWritemask?: boolean[] };
  getClone(preserveAutoClear?: boolean): DrawingContextLike;
  setBlendMode(blendMode: number): void;
  use(): void;
  release(): void;
  clear(bits?: number): void;
}

interface RenderNodeManagerLike {
  hasNode(name: string): boolean;
  addNodeConstructor(name: string, ctor: unknown): void;
  getNode(name: string): unknown;
  setCurrentBatchNode(node: unknown, drawingContext: DrawingContextLike): void;
  finishBatch(): void;
}

interface V4Renderer {
  gl: WebGLRenderingContext;
  whiteTexture: unknown;
  renderNodes: RenderNodeManagerLike;
  glWrapper: { update(state: object, force?: boolean): void };
}

/** The node: Phaser's BatchHandlerQuad drawing one triangle per instance, with the two-colour vertex layout. */
export interface OpenBoneBatchHandler {
  readonly name: string;
  /**
   * Add one triangle. `v` is x, y, u, v for each corner (x, y in the drawing context's pixels, uv with y = 0 at the
   * top of the image); `tint` / `dark` are packed 0xAARRGGBB colours per corner, `dark` 0 for none.
   */
  batchTriangle(drawingContext: DrawingContextLike, glTexture: unknown, v: ArrayLike<number>, tint: ArrayLike<number>, dark: ArrayLike<number>): void;
}

/** BatchHandlerQuad's members the node uses (Phaser 4.0+). */
interface BatchHandlerQuadInternals {
  manager: RenderNodeManagerLike;
  instanceCount: number;
  instancesPerBatch: number;
  floatsPerInstance: number;
  vertexBufferLayout: { buffer: { viewF32: Float32Array; viewU32: Uint32Array } };
  currentBatchEntry: { count: number };
  _renderOptionsChanged: boolean;
  updateRenderOptions(options: object): void;
  updateShaderConfig(): void;
  run(drawingContext: DrawingContextLike): void;
  batchTextures(glTexture: unknown, options: object): number;
}

type BatchHandlerQuadClass = new (manager: RenderNodeManagerLike, config?: object) => BatchHandlerQuadInternals;
interface AdditionMakers {
  MakeGetTexCoordOut(): object;
  MakeDefineTexCount(count: number): object;
  MakeGetTexture(count?: number): object;
}

let NodeClass: (new (manager: RenderNodeManagerLike) => OpenBoneBatchHandler) | null = null;

/** The node class, defined on first use (so importing this module does not need Phaser's WebGL renderer). */
export function openBoneBatchHandlerClass() {
  const WebGL = Phaser.Renderer.WebGL as unknown as { RenderNodes: { BatchHandlerQuad: BatchHandlerQuadClass }; ShaderAdditionMakers: AdditionMakers };
  const Base = WebGL.RenderNodes.BatchHandlerQuad;
  const make = WebGL.ShaderAdditionMakers;
  return (NodeClass ??= class extends Base implements OpenBoneBatchHandler {
    declare readonly name: string;
    private options = { multiTexturing: true, lighting: false, smoothPixelArt: false, alphaStrategy: "keep" as unknown };

    constructor(manager: RenderNodeManagerLike) {
      super(manager, {
        name: RENDER_NODE,
        // Each triangle is drawn as part of BatchHandler's triangle strip (the only topology Phaser 4.0 has),
        // joined to its neighbours by degenerate triangles: indices i, i, i+1, i+2, i+2, i+2.
        verticesPerInstance: 3,
        indicesPerInstance: 6,
        shaderName: "OPENBONE_TWO_COLOR",
        vertexSource: VERT,
        fragmentSource: FRAG,
        shaderAdditions: [make.MakeGetTexCoordOut(), make.MakeDefineTexCount(1), make.MakeGetTexture(), TINT],
        vertexBufferLayout: {
          usage: "DYNAMIC_DRAW",
          layout: [
            { name: "inPosition", size: 2 },
            { name: "inTexCoord", size: 2 },
            { name: "inTexDatum" },
            { name: "inTint", size: 4, type: "UNSIGNED_BYTE", normalized: true },
            { name: "inDark", size: 4, type: "UNSIGNED_BYTE", normalized: true },
          ],
        },
      });
    }

    /** Called by BatchHandler's constructor to fill the (static) index buffer. */
    _generateElementIndices(instances: number) {
      const indices = new Uint16Array(instances * 6);
      for (let n = 0, o = 0; n < instances; n++) {
        const i = n * 3;
        indices[o++] = i;
        indices[o++] = i;
        indices[o++] = i + 1;
        indices[o++] = i + 2;
        indices[o++] = i + 2;
        indices[o++] = i + 2;
      }
      return indices.buffer;
    }

    batchTriangle(ctx: DrawingContextLike, glTexture: unknown, v: ArrayLike<number>, tint: ArrayLike<number>, dark: ArrayLike<number>) {
      if (this.instanceCount === 0) this.manager.setCurrentBatchNode(this, ctx);
      const options = this.options;
      options.alphaStrategy = ctx.alphaStrategy ?? "keep";
      this.updateRenderOptions(options);
      if (this._renderOptionsChanged) {
        this.run(ctx);
        this.updateShaderConfig();
      }
      const datum = this.batchTextures(glTexture, options);
      const { viewF32: f32, viewU32: u32 } = this.vertexBufferLayout.buffer;
      let o = this.instanceCount * this.floatsPerInstance;
      for (let k = 0; k < 3; k++) {
        f32[o++] = v[k * 4];
        f32[o++] = v[k * 4 + 1];
        f32[o++] = v[k * 4 + 2];
        // Phaser 4 textures are uploaded bottom row first (GL orientation).
        f32[o++] = 1 - v[k * 4 + 3];
        f32[o++] = datum;
        u32[o++] = tint[k];
        u32[o++] = dark[k];
      }
      this.instanceCount++;
      this.currentBatchEntry.count++;
      if (this.instanceCount === this.instancesPerBatch) this.run(ctx);
    }
  });
}

/** The renderer's OpenBone batch node, registered the first time it is needed. */
export function openBoneBatchHandler(renderer: unknown): OpenBoneBatchHandler {
  const nodes = (renderer as V4Renderer).renderNodes;
  if (!nodes.hasNode(RENDER_NODE)) nodes.addNodeConstructor(RENDER_NODE, openBoneBatchHandlerClass());
  return nodes.getNode(RENDER_NODE) as OpenBoneBatchHandler;
}

type StencilMode = "none" | "write" | "test" | "testInverse";

/** Draw an OpenBone object with Phaser 4's WebGL renderer (a RenderSteps step: no `this`). */
export function renderWebGL4(
  renderer: unknown,
  src: RenderSource & Phaser.GameObjects.GameObject & { scrollFactorX: number; scrollFactorY: number },
  drawingContext: DrawingContextLike,
  parentMatrix?: Phaser.GameObjects.Components.TransformMatrix,
) {
  const r = renderer as V4Renderer;
  const gl = r.gl;
  const camera = drawingContext.camera;
  camera.addToRenderList(src);
  const getCalc = Phaser.GameObjects.GetCalcMatrix as unknown as (s: unknown, c: unknown, p: unknown, ignoreCameraPosition: boolean) => { calc: Affine };
  const calc = getCalc(src, camera, parentMatrix, !drawingContext.useCanvas).calc;
  const node = openBoneBatchHandler(r);
  const modes = blendModes(r);
  // Camera alpha is applied when Phaser 4 composites the camera.
  const alpha = src.alpha;
  const pos = projector(calc, camera.roundPixels);
  const ppu = Math.sqrt(Math.abs(calc.a * calc.d - calc.b * calc.c));
  const batches = src.currentBatches();
  src.beginTextFrame();
  // Phaser 4.0's contexts carry no stencil / colour mask state, so whatever is set here has to be undone by hand.
  const legacy = drawingContext.state.stencil === undefined;
  const KEEP = gl.KEEP;

  let ctx = drawingContext;
  let ctxKey = `${drawingContext.blendMode}:none`;
  let touchedStencil = false;
  const contextFor = (blend: number, stencil: StencilMode) => {
    const key = `${blend}:${stencil}`;
    if (key === ctxKey) return ctx;
    r.renderNodes.finishBatch();
    if (ctx !== drawingContext) ctx.release();
    ctxKey = key;
    if (blend === drawingContext.blendMode && stencil === "none" && !(legacy && touchedStencil)) return (ctx = drawingContext);
    ctx = drawingContext.getClone();
    ctx.setBlendMode(blend);
    if (stencil === "write") {
      ctx.state.stencil = { enabled: true, func: { func: gl.ALWAYS, ref: 1, mask: 0xff }, op: { fail: KEEP, zfail: KEEP, zpass: gl.REPLACE }, clear: 0, writeMask: 0xff };
      ctx.state.colorWritemask = [false, false, false, false];
      touchedStencil = true;
    } else {
      // "testInverse" draws where the mask did not write (inverse clipping).
      if (stencil === "test" || stencil === "testInverse") ctx.state.stencil = { enabled: true, func: { func: gl.EQUAL, ref: stencil === "test" ? 1 : 0, mask: 0xff }, op: { fail: KEEP, zfail: KEEP, zpass: KEEP }, clear: 0, writeMask: 0 };
      else if (legacy && touchedStencil) ctx.state.stencil = { enabled: false, func: { func: gl.ALWAYS, ref: 0, mask: 0xff }, op: { fail: KEEP, zfail: KEEP, zpass: KEEP }, clear: 0 };
      if (legacy && touchedStencil) ctx.state.colorWritemask = [true, true, true, true];
    }
    ctx.use();
    return ctx;
  };

  const v = new Float64Array(12);
  const tint = new Uint32Array(3);
  const dark = new Uint32Array(3);
  // Phaser's own contexts draw only where the stencil is 0, so a mask must not stay behind in the buffer.
  const clearMask = () => contextFor(Phaser.BlendModes.NORMAL, "write").clear(gl.STENCIL_BUFFER_BIT);
  let clip: ClipRegion | undefined;
  for (const b of batches) {
    if (b.clip !== clip) {
      clip = b.clip;
      if (clip) {
        const w = contextFor(Phaser.BlendModes.NORMAL, "write");
        w.clear(gl.STENCIL_BUFFER_BIT);
        const p = clip.polygon;
        const white = r.whiteTexture;
        tint.fill(0xffffffff);
        dark.fill(0);
        for (let k = 0; k + 2 < clip.indices.length; k += 3) {
          for (let j = 0; j < 3; j++) {
            const i = clip.indices[k + j];
            const [tx, ty] = pos(p[i * 2], p[i * 2 + 1]);
            v[j * 4] = tx;
            v[j * 4 + 1] = ty;
            v[j * 4 + 2] = 1;
            v[j * 4 + 3] = 1;
          }
          node.batchTriangle(w, white, v, tint, dark);
        }
      } else clearMask();
    }
    const c = contextFor(modes[b.blend] ?? Phaser.BlendModes.NORMAL, clip ? (clip.inverse ? "testInverse" : "test") : "none");
    const tex = src.glTextureOf(b, r, ppu);
    const { vertices: p, uvs, colors: col, indices, dark: dk } = b;
    for (let k = 0; k < indices.length; k += 3) {
      for (let j = 0; j < 3; j++) {
        const i = indices[k + j];
        const [tx, ty] = pos(p[i * 2], p[i * 2 + 1]);
        v[j * 4] = tx;
        v[j * 4 + 1] = ty;
        v[j * 4 + 2] = uvs[i * 2];
        v[j * 4 + 3] = uvs[i * 2 + 1];
        tint[j] = packTint(col[i * 4], col[i * 4 + 1], col[i * 4 + 2], col[i * 4 + 3] * alpha);
        dark[j] = dk ? packDark(dk[i * 3], dk[i * 3 + 1], dk[i * 3 + 2]) : 0;
      }
      node.batchTriangle(c, tex, v, tint, dark);
    }
  }
  if (clip) clearMask();
  r.renderNodes.finishBatch();
  if (ctx !== drawingContext) ctx.release();
  if (legacy && touchedStencil)
    r.glWrapper.update({
      stencil: { enabled: false, func: { func: gl.ALWAYS, ref: 0, mask: 0xff }, op: { fail: KEEP, zfail: KEEP, zpass: KEEP }, clear: 0 },
      colorWritemask: [true, true, true, true],
    });
  src.batches = batches.length;
}
