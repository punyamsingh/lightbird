import {
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  Texture,
  WebGLRenderer,
} from "three";
import { INSTANCE_STRIDE, packInstances, type SceneModel } from "./scene-model";
import { fragmentShader, vertexShader } from "./shaders";

/** Same-origin, so it is neither blocked by the site's embedder policy nor tainted for WebGL. */
const LOGO_SRC = "/lightbird-logo.png";
/** The canvas paints the ground behind the icons itself. */
const GROUND = 0x000000;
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

/**
 * Asking for the context ourselves keeps a browser without WebGL 2 quiet; left to the renderer,
 * a failure is logged as an error. Nothing here needs depth, stencil or multisampling: the icons
 * are flat, never overlap, and fade to nothing well inside the edges of their quads.
 *
 * A browser that could only draw in software gives no context: a decoration is not worth a
 * processor core, and the page is complete without it.
 */
function createRenderer(canvas: HTMLCanvasElement): WebGLRenderer | null {
  const context = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!context) return null;
  try {
    const renderer = new WebGLRenderer({ canvas, context });
    renderer.setClearColor(GROUND, 1);
    renderer.sortObjects = false;
    return renderer;
  } catch {
    return null;
  }
}

/**
 * The tints go to the shader as the plain sRGB values they were picked as. The shader mixes and
 * writes them untouched, so no colour management may convert them on the way in.
 */
function tintAttribute(count: number): InstancedBufferAttribute {
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const tint = TINTS[i % TINTS.length];
    values[i * 3] = (tint >> 16) / 255;
    values[i * 3 + 1] = ((tint >> 8) & 255) / 255;
    values[i * 3 + 2] = (tint & 255) / 255;
  }
  return new InstancedBufferAttribute(values, 3);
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
  const renderer = createRenderer(canvas);
  if (!renderer) return null;

  const values = new Float32Array(capacity * INSTANCE_STRIDE);
  const instances = new InstancedInterleavedBuffer(values, INSTANCE_STRIDE).setUsage(DynamicDrawUsage);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], 3),
  );
  geometry.setAttribute("aCenter", new InterleavedBufferAttribute(instances, 2, 0));
  geometry.setAttribute("aSize", new InterleavedBufferAttribute(instances, 1, 2));
  geometry.setAttribute("aTurn", new InterleavedBufferAttribute(instances, 3, 3));
  geometry.setAttribute("aGlow", new InterleavedBufferAttribute(instances, 2, 6));
  geometry.setAttribute("aTint", tintAttribute(capacity));
  geometry.instanceCount = 0;

  const texture = new Texture();
  const material = new ShaderMaterial({
    uniforms: { map: { value: texture } },
    vertexShader,
    fragmentShader,
    transparent: true,
    premultipliedAlpha: true,
    depthTest: false,
    depthWrite: false,
  });

  // The instances are placed by the shader, so the quad's own bounds say nothing about them.
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  // One unit is one CSS pixel, with the origin at the bottom-left of the viewport.
  const camera = new OrthographicCamera(0, 1, 1, 0, -1, 1);

  let loaded = false;
  let lost = false;
  let shown = false;

  const image = new Image();
  image.decoding = "async";
  image.onload = () => {
    texture.image = image;
    texture.needsUpdate = true;
    loaded = true;
    onReady();
  };
  image.src = LOGO_SRC;

  const onContextLost = () => {
    lost = true;
  };
  // A lost context comes back empty. The renderer rebuilds its own state, in a listener added
  // before this one, and that puts back a ground it clears to nothing. So the ground is set
  // again here, and painted at once: no frame will follow while the scene is faded out.
  const onContextRestored = () => {
    lost = false;
    renderer.setClearColor(GROUND, 1);
    renderer.clearColor();
    if (loaded) onReady();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  host.append(canvas);

  return {
    get ready() {
      return loaded && !lost;
    },

    resize(width, height) {
      renderer.setPixelRatio(pixelRatio());
      renderer.setSize(width, height, false);
      camera.right = width;
      camera.top = height;
      camera.updateProjectionMatrix();
    },

    draw(model) {
      // Follows the window onto a screen of another density; it does nothing while that is unchanged.
      renderer.setPixelRatio(pixelRatio());
      geometry.instanceCount = packInstances(model, values);
      instances.needsUpdate = true;
      renderer.render(scene, camera);
      if (!shown) {
        shown = true;
        canvas.style.opacity = "1";
      }
    },

    dispose() {
      image.onload = null;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      geometry.dispose();
      material.dispose();
      texture.dispose();
      renderer.dispose();
      // Hand the context back now rather than whenever the canvas is collected.
      if (!lost) renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
