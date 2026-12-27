import { INSTANCE_STRIDE, packInstances, type SceneModel } from "./scene-model";
import { fragmentShader, vertexShader } from "./shaders";

/** Same-origin, so it is neither blocked by the site's embedder policy nor tainted for WebGL. */
const LOGO_SRC = "/lightbird-logo.png";
/** Sharper than this costs more fill than soft, dim icons can show. */
const MAX_PIXEL_RATIO = 2;
/** Quiet colours that sit just above the black ground. */
const TINTS = [0x141c26, 0x182434, 0x10263c, 0x1c2632, 0x0e1e30, 0x1a2230];

export interface Painter {
  /** True once the logo has loaded, and for as long as the graphics context is usable. */
  readonly ready: boolean;
  /** Sizes the drawing to the viewport, in CSS pixels. */
  resize(width: number, height: number): void;
  draw(scene: SceneModel): void;
  dispose(): void;
}

function pixelRatio(): number {
  return Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
}

/** The two triangles of a quad, as a strip, around its centre. */
const CORNERS = new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]);
/** What each icon sends to the shader every frame: attribute, floats, and place in its stride. */
const INSTANCE_LAYOUT = [
  ["aCenter", 2, 0],
  ["aSize", 1, 2],
  ["aTurn", 3, 3],
  ["aGlow", 2, 6],
] as const;

/**
 * Nothing here needs depth, stencil or multisampling: the icons are flat, never overlap, and fade
 * to nothing well inside the edges of their quads.
 *
 * A browser that could only draw in software gives no context: a decoration is not worth a
 * processor core, and the page is complete without it.
 */
const CONTEXT: WebGLContextAttributes = {
  antialias: false,
  depth: false,
  stencil: false,
  powerPreference: "low-power",
  failIfMajorPerformanceCaveat: true,
};

/** The tints as the plain sRGB values they were picked as: the shader writes them untouched. */
function tintValues(count: number): Float32Array {
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const tint = TINTS[i % TINTS.length];
    values[i * 3] = (tint >> 16) / 255;
    values[i * 3 + 1] = ((tint >> 8) & 255) / 255;
    values[i * 3 + 2] = (tint & 255) / 255;
  }
  return values;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexShader],
    [gl.FRAGMENT_SHADER, fragmentShader],
  ] as const) {
    const shader = gl.createShader(type);
    // Both calls return null while the context is lost.
    if (!program || !shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  if (!program) return null;
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/**
 * Puts everything the drawing needs on the graphics card, where it stays bound: this is the only
 * thing the context ever draws. Returns the place of the viewport uniform, or null when the
 * context cannot be used. Losing the context loses all of it.
 */
function setUpContext(gl: WebGL2RenderingContext, values: Float32Array): WebGLUniformLocation | null {
  const program = createProgram(gl);
  if (!program) return null;
  gl.useProgram(program);

  const feed = (name: string, size: number, stride: number, offset: number, perIcon: boolean) => {
    const at = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, offset * 4);
    if (perIcon) gl.vertexAttribDivisor(at, 1);
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, CORNERS, gl.STATIC_DRAW);
  feed("aCorner", 2, 2, 0, false);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, tintValues(values.length / INSTANCE_STRIDE), gl.STATIC_DRAW);
  feed("aTint", 3, 3, 0, true);
  // Last, so it is the buffer that every frame writes to.
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, values.byteLength, gl.DYNAMIC_DRAW);
  for (const [name, size, offset] of INSTANCE_LAYOUT) feed(name, size, INSTANCE_STRIDE, offset, true);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  // The shader writes premultiplied colour.
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  // The canvas paints the ground behind the icons itself.
  gl.clearColor(0, 0, 0, 1);
  return gl.getUniformLocation(program, "viewport");
}

/** The smaller copies of the logo are what the shader reads the halo from. */
function uploadLogo(gl: WebGL2RenderingContext, image: HTMLImageElement): void {
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/**
 * Draws the scene into a canvas of its own inside `host`: every icon is one instance of a single
 * quad, so a frame is one draw call. Returns null when WebGL 2 is not available. `onReady` runs
 * each time the painter becomes able to draw: when the logo arrives, and after a lost graphics
 * context comes back.
 */
export function createPainter(host: HTMLElement, capacity: number, onReady: () => void): Painter | null {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  // Unseen until its first frame, then eased in: where the page behind is not quite black, the
  // ground must not arrive as a cut.
  canvas.style.cssText = "display:block;width:100%;height:100%;opacity:0;transition:opacity 0.6s";
  const gl = canvas.getContext("webgl2", CONTEXT);
  if (!gl) return null;

  const values = new Float32Array(capacity * INSTANCE_STRIDE);
  let viewport = setUpContext(gl, values);
  if (!viewport) return null;

  let width = 0;
  let height = 0;
  let loaded = false;
  let lost = false;
  let shown = false;

  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    loaded = true;
    // A context that is lost now gets the logo when it comes back.
    if (lost) return;
    uploadLogo(gl, image);
    onReady();
  };
  image.src = LOGO_SRC;

  /** Sizing a canvas clears it, so it is only sized when its size changes. */
  const fit = () => {
    const ratio = pixelRatio();
    const across = Math.floor(width * ratio);
    const down = Math.floor(height * ratio);
    if (canvas.width === across && canvas.height === down) return;
    canvas.width = across;
    canvas.height = down;
    gl.viewport(0, 0, across, down);
  };

  const onContextLost = (event: Event) => {
    // Without this the browser never gives the context back.
    event.preventDefault();
    lost = true;
  };
  // A lost context comes back empty, so all of it is set up again. The ground is painted at once:
  // no frame will follow while the scene is faded out.
  const onContextRestored = () => {
    viewport = setUpContext(gl, values);
    if (!viewport) return;
    lost = false;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!loaded) return;
    uploadLogo(gl, image);
    onReady();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  host.append(canvas);

  return {
    get ready() {
      return loaded && !lost;
    },

    resize(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
      fit();
    },

    draw(model) {
      // Follows the window onto a screen of another density.
      fit();
      const count = packInstances(model, values);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (count > 0) {
        gl.uniform2f(viewport, width, height);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, values, 0, count * INSTANCE_STRIDE);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      }
      if (!shown) {
        shown = true;
        canvas.style.opacity = "1";
      }
    },

    dispose() {
      image.onload = null;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      // Hands the context back now, with everything in it, rather than whenever the canvas is
      // collected.
      if (!lost) gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    },
  };
}
