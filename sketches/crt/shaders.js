/**
 * GLSL fragment shaders for the Analog CRT sketch (stored as strings).
 * Used by sketches/crt/crt.js through window.CRT.shaders.
 */
window.CRT = window.CRT || {};

(function () {
  // ---------- CRT effect fragment shader (GLSL, stored as a string) ----------
  // createFilterShader() already provides: tex0 (the canvas image), vTexCoord,
  // canvasSize (canvas size in pixels) and texelSize (1 / size).
  const CRT_FRAG = `
precision highp float;

varying vec2 vTexCoord;
uniform sampler2D tex0;
uniform vec2 canvasSize;
uniform vec2 texelSize;

uniform float uTime;
uniform float uCurve;   // screen curvature strength
uniform float uScan;    // scanline + RGB mask strength
uniform float uNoise;   // noise, jitter, glitch
uniform float uAberr;   // red/blue color shift

float rand(vec2 co) {
  return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
}

// Barrel distortion: points near the edge are pushed outward -> the screen looks convex
vec2 curveUV(vec2 uv) {
  uv = uv * 2.0 - 1.0;
  vec2 off = abs(uv.yx) / vec2(5.0, 4.0);
  uv = uv + uv * off * off * uCurve;
  return uv * 0.5 + 0.5;
}

// Sample the color with chromatic aberration (R to the right, B to the left)
vec3 sampleColor(vec2 uv) {
  float ab = 0.0025 * uAberr;
  return vec3(
    texture2D(tex0, uv + vec2(ab, 0.0)).r,
    texture2D(tex0, uv).g,
    texture2D(tex0, uv - vec2(ab, 0.0)).b
  );
}

void main() {
  vec2 uv = curveUV(vTexCoord);

  // Outside the curved screen = black bezel
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Horizontal jitter per line (unstable analog signal)
  float line = floor(uv.y * canvasSize.y / 2.0);
  float tick = floor(uTime * 24.0);
  uv.x += (rand(vec2(line, tick)) - 0.5) * 0.002 * uNoise;

  // Every now and then a glitch band shifts far sideways
  float hasGlitch = step(0.96, rand(vec2(tick, 7.0)));
  float glitchPos = rand(vec2(tick, 3.0));
  uv.x += hasGlitch * step(abs(uv.y - glitchPos), 0.025) * 0.02 * uNoise;

  vec3 col = sampleColor(uv);

  // Simple glow / bloom: add a little of the neighbouring colors
  vec3 glow = texture2D(tex0, uv + texelSize * vec2( 3.0, 0.0)).rgb
            + texture2D(tex0, uv + texelSize * vec2(-3.0, 0.0)).rgb
            + texture2D(tex0, uv + texelSize * vec2(0.0,  3.0)).rgb
            + texture2D(tex0, uv + texelSize * vec2(0.0, -3.0)).rgb;
  col += glow * 0.12;

  // Horizontal scanlines (a dark line every ~3 pixels)
  float s = 0.5 + 0.5 * sin(uv.y * canvasSize.y * 3.14159 * 0.66);
  col *= mix(1.0, 0.55 + 0.45 * s, uScan);

  // Vertical RGB phosphor mask (like the color dot layout of a tube screen)
  float m = mod(gl_FragCoord.x, 3.0);
  vec3 mask = m < 1.0 ? vec3(1.0, 0.8, 0.8) : (m < 2.0 ? vec3(0.8, 1.0, 0.8) : vec3(0.8, 0.8, 1.0));
  col *= mix(vec3(1.0), mask, 0.6 * uScan);

  // Rolling bar: a bright band slowly moving vertically
  float bar = fract(uv.y - uTime * 0.08);
  col += smoothstep(0.0, 0.06, bar) * (1.0 - smoothstep(0.06, 0.2, bar)) * 0.07;

  // Noise / grain
  col += (rand(uv * canvasSize + fract(uTime) * 100.0) - 0.5) * 0.18 * uNoise;

  // Brightness flicker
  col *= 0.96 + 0.04 * sin(uTime * 120.0);

  // Vignette: darker screen corners
  float v = 16.0 * uv.x * uv.y * (1.0 - uv.x) * (1.0 - uv.y);
  col *= pow(v, 0.3);

  gl_FragColor = vec4(col, 1.0);
}
`;

  // ---------- Phosphor Grid fragment shader ----------
  // The picture is split into tall cells. Each cell becomes one soft, rounded
  // vertical dash whose brightness follows the picture, in green phosphor
  // with a glow that bleeds from bright areas.
  const GRID_FRAG = `
precision highp float;

varying vec2 vTexCoord;
uniform sampler2D tex0;
uniform vec2 canvasSize;
uniform vec2 uCell; // cell size in pixels (width, height)

float lum(vec2 uv) {
  return dot(texture2D(tex0, uv).rgb, vec3(0.299, 0.587, 0.114));
}

// Brightness of one cell: centre + 4 inner points, so thin lines aren't missed
float cellLum(vec2 center, vec2 q) {
  float c = lum(center);
  float a = lum(center + vec2( q.x,  q.y));
  float b = lum(center + vec2(-q.x,  q.y));
  float d = lum(center + vec2( q.x, -q.y));
  float e = lum(center + vec2(-q.x, -q.y));
  float mx = max(c, max(max(a, b), max(d, e)));
  float avg = (c + a + b + d + e) / 5.0;
  // contrast curve: deep darks, glowing highlights (like the phosphor references)
  return smoothstep(0.06, 0.85, mix(avg, mx, 0.5));
}

void main() {
  vec2 px = vTexCoord * canvasSize;
  vec2 cell = floor(px / uCell);
  vec2 local = (px - cell * uCell) / uCell - 0.5; // -0.5 .. 0.5 inside the cell
  vec2 step = uCell / canvasSize;                  // one cell in uv units
  vec2 center = (cell + 0.5) * step;
  vec2 q = step * 0.25;

  float l = cellLum(center, q);

  // Soft rounded vertical dash (rounded-box distance, smooth edge)
  vec2 halfSize = vec2(0.22, 0.40);
  float r = 0.14;
  vec2 d = abs(local) - halfSize + r;
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
  float dash = 1.0 - smoothstep(-0.04, 0.08, dist);

  // Glow: average brightness of the neighbouring cells
  float g = (cellLum(center + vec2(step.x, 0.0), q) + cellLum(center - vec2(step.x, 0.0), q)
           + cellLum(center + vec2(0.0, step.y), q) + cellLum(center - vec2(0.0, step.y), q)) * 0.25;
  float glow = l * 0.6 + g * 0.4;

  vec3 bg = vec3(0.01, 0.05, 0.04);
  vec3 mint = vec3(0.55, 1.0, 0.8);
  vec3 dashColor = mix(vec3(0.05, 0.35, 0.22), mint, l) + vec3(0.35) * smoothstep(0.75, 1.0, l);

  vec3 col = bg + dashColor * dash * (0.15 + 0.95 * l) * l + vec3(0.08, 0.50, 0.34) * glow * glow * 0.45;
  gl_FragColor = vec4(col, 1.0);
}
`;

  window.CRT.shaders = { CRT_FRAG, GRID_FRAG };
})();
