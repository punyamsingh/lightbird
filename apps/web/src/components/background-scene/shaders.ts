import { QUAD_SCALE } from "./scene-model";

/**
 * One quad per icon. Each instance carries its centre and size in CSS pixels, three turns in
 * radians, a resting tint, and how lit and how faded it is.
 */
export const vertexShader = /* glsl */ `
precision highp float;

// The viewport, in CSS pixels, with the origin at its bottom-left corner.
uniform vec2 viewport;

attribute vec2 aCorner;
attribute vec2 aCenter;
attribute float aSize;
attribute vec3 aTurn;
attribute vec3 aTint;
attribute vec2 aGlow;

varying vec2 vUv;
varying vec3 vTint;
varying float vHover;
varying float vFade;

void main() {
  vUv = aCorner + 0.5;
  vTint = aTint;
  vHover = aGlow.x;
  vFade = aGlow.y;

  // Turn the quad about z, then y, then x. There is no perspective, so depth drops out and
  // the two tumbling turns only foreshorten the quad.
  vec3 s = sin(aTurn);
  vec3 c = cos(aTurn);
  vec2 corner = aCorner * aSize;
  vec2 spun = vec2(corner.x * c.z - corner.y * s.z, corner.x * s.z + corner.y * c.z);
  vec2 tumbled = vec2(spun.x * c.y, spun.y * c.x + spun.x * s.x * s.y);

  gl_Position = vec4((aCenter + tumbled) / viewport * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * A flat tint shaped by the logo's own light and dark, easing to brand blue with a soft halo as
 * the icon lights up. The halo is the logo's alpha read from a small mip, which blurs it for
 * free. Output is premultiplied.
 */
export const fragmentShader = /* glsl */ `
precision highp float;

uniform sampler2D map;

varying vec2 vUv;
varying vec3 vTint;
varying float vHover;
varying float vFade;

void main() {
  // The logo sits in the middle of its quad, which leaves room for the halo round it.
  vec2 uv = (vUv - 0.5) * ${QUAD_SCALE.toFixed(1)} + 0.5;
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  vec4 tex = texture2D(map, clamp(uv, 0.0, 1.0)) * inside;
  float soft = texture2D(map, clamp(uv, 0.0, 1.0), 4.0).a;

  float lum = dot(tex.rgb, vec3(0.3, 0.5, 0.2));
  vec3 resting = vTint * (0.7 + 0.7 * lum);
  vec3 lit = mix(vec3(0.08, 0.52, 0.95), vec3(0.86, 0.94, 1.0), lum * lum);
  vec3 color = mix(resting, lit, vHover);

  float alpha = tex.a * vFade;
  float reach = 1.0 - smoothstep(0.22, 0.5, length(vUv - 0.5));
  float halo = soft * reach * vHover * 0.5 * vFade;
  gl_FragColor = vec4(color * alpha + vec3(0.06, 0.45, 1.0) * halo * (1.0 - alpha), max(alpha, halo));
}
`;
