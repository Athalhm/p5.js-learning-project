/**
 * ANALOG CRT OBJECT
 * A spinning 3D object (green phosphor vector style), then the whole canvas
 * gets a tube TV (CRT) look using a filter shader.
 *
 * Every frame:
 *   1. Draw the grid floor + 3D object on the WEBGL canvas.
 *   2. Draw the OSD text (CH, PLAY, timecode) from a 2D buffer on top of the object.
 *   3. p.filter(crtShader) -> curved screen, scanlines, color aberration, noise, etc.
 *
 * Controls (when the panel is open): effect sliders, keys 1/2/3 switch shape,
 * drag the mouse to rotate the object, S saves a PNG.
 */
(function () {
  const ID = "crt";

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

  const SHAPE_NAMES = ["Torus Knot", "Globe", "Cube"];

  const sketch = (p) => {
    let crtShader;
    let osd; // 2D buffer for the On-Screen Display text
    let mode = "overview";

    let shape = 0; // index into SHAPE_NAMES
    let rotX = -0.3;
    let rotY = 0;
    let velX = 0.003;
    let velY = 0.01;
    let drag = null;
    let scale = 1; // animated so the object fits both the small panel and full screen

    const effects = { curve: 1, scan: 0.8, noise: 0.6, aberr: 1 };
    let shapeChoice;

    p.setup = () => {
      p.pixelDensity(1); // the CRT look doesn't need retina, and it is lighter
      const c = p.createCanvas(p.windowWidth, p.windowHeight, p.WEBGL);
      crtShader = p.createFilterShader(CRT_FRAG);
      createOSD();
      attachDrag(c.elt);
      createControls();
    };

    function createOSD() {
      osd = p.createGraphics(p.width, p.height);
      osd.pixelDensity(1);
    }

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      osd.remove();
      createOSD();
    };

    // ---------- Mouse drag to rotate the object ----------
    function attachDrag(el) {
      el.style.touchAction = "none";
      el.addEventListener("pointerdown", (e) => {
        if (mode !== "focused") return;
        drag = { x: e.clientX, y: e.clientY };
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener("pointermove", (e) => {
        if (!drag) return;
        velY = (e.clientX - drag.x) * 0.006;
        velX = (e.clientY - drag.y) * 0.006;
        rotY += velY;
        rotX += velX;
        drag = { x: e.clientX, y: e.clientY };
      });
      const release = () => (drag = null);
      el.addEventListener("pointerup", release);
      el.addEventListener("pointercancel", release);
    }

    // ---------- HTML control panel ----------
    function createControls() {
      const box = document.getElementById("controls-crt");
      UI.slider(
        box,
        "Screen curve",
        0,
        2,
        effects.curve,
        0.1,
        (v) => (effects.curve = v),
      );
      UI.slider(
        box,
        "Scanlines",
        0,
        1,
        effects.scan,
        0.1,
        (v) => (effects.scan = v),
      );
      UI.slider(
        box,
        "Noise & glitch",
        0,
        2,
        effects.noise,
        0.1,
        (v) => (effects.noise = v),
      );
      UI.slider(
        box,
        "Color aberration",
        0,
        3,
        effects.aberr,
        0.1,
        (v) => (effects.aberr = v),
      );
      shapeChoice = UI.choice(box, SHAPE_NAMES, shape, (i) => (shape = i));
      UI.button(box, "Save PNG", save);
      UI.info(
        box,
        "Drag to rotate · keys <b>1–3</b> switch shape · <b>S</b> save",
      );
    }

    function save() {
      p.saveCanvas("analog-crt", "png");
    }

    p.keyPressed = () => {
      if (window.DASHBOARD.focused !== ID) return;
      if (["1", "2", "3"].includes(p.key)) {
        shape = Number(p.key) - 1;
        shapeChoice.setActive(shape);
      }
      if (p.key === "s" || p.key === "S") save();
    };

    // ---------- Drawing ----------
    p.draw = () => {
      const t = p.millis() / 1000;
      const w = p.width;
      const h = p.height;

      // In overview the panel is only ~1/3 of the screen, so the object is smaller
      const target =
        mode === "focused" ? Math.min(w, h) * 0.26 : Math.min(w / 3, h) * 0.34;
      scale = p.lerp(scale, target, 0.08);

      // Rotation: after a drag the speed slowly returns to normal
      if (!drag) {
        velY = p.lerp(velY, 0.01, 0.03);
        velX = p.lerp(velX, 0.003, 0.03);
        rotY += velY;
        rotX += velX;
      }

      p.background(2, 10, 5);
      drawFloor(t, scale);

      p.push();
      p.translate(0, -scale * 0.1, 0);
      p.rotateX(rotX);
      p.rotateY(rotY);
      if (shape === 0) torusKnot(scale, t);
      else if (shape === 1) globe(scale);
      else cube(scale, t);
      p.pop();

      // OSD is drawn in front: clear the depth buffer first so the object can't cover it
      drawOSD(t);
      p.drawingContext.clear(p.drawingContext.DEPTH_BUFFER_BIT);
      p.image(osd, -w / 2, -h / 2, w, h);

      // CRT effect over the whole canvas
      crtShader.setUniform("uTime", t);
      crtShader.setUniform("uCurve", effects.curve);
      crtShader.setUniform("uScan", effects.scan);
      crtShader.setUniform("uNoise", effects.noise);
      crtShader.setUniform("uAberr", effects.aberr);
      p.filter(crtShader);
    };

    // Retro grid floor moving toward the camera
    function drawFloor(t, s) {
      const y = s * 1.6;
      const spacing = s * 0.5;
      const count = 24;
      const offset = (t * spacing * 0.8) % spacing;

      p.push();
      p.strokeWeight(1);
      for (let i = -count; i <= count; i++) {
        // lines running into the distance
        p.stroke(40, 160, 70, 150);
        p.line(i * spacing, y, -count * spacing, i * spacing, y, spacing * 4);
      }
      for (let j = -count; j <= 4; j++) {
        // cross lines, moving toward the camera
        const z = j * spacing + offset;
        const fade = p.map(z, -count * spacing, spacing * 4, 20, 170);
        p.stroke(40, 160, 70, fade);
        p.line(-count * spacing, y, z, count * spacing, y, z);
      }
      p.pop();
    }

    // Shape 1: (2,3) torus knot, drawn as 3 line strands
    function torusKnot(s, t) {
      const P = 2;
      const Q = 3;
      const steps = 400;
      p.push();
      p.noFill();
      for (let strand = 0; strand < 3; strand++) {
        const r = s * (0.38 + strand * 0.07);
        const phase = strand * 0.15 + t * 0.4;
        p.stroke(110 + strand * 40, 255, 140 + strand * 20);
        p.strokeWeight(strand === 1 ? 4 : 2);
        p.beginShape();
        for (let i = 0; i <= steps; i++) {
          const a = (i / steps) * p.TWO_PI;
          const R = s * 0.75 + r * Math.cos(Q * a + phase);
          p.vertex(
            R * Math.cos(P * a),
            R * Math.sin(P * a),
            r * Math.sin(Q * a + phase),
          );
        }
        p.endShape();
      }
      p.pop();
    }

    // Shape 2: wireframe globe + orbit ring
    function globe(s) {
      p.push();
      // dark inner sphere hides the back lines (makes it look solid)
      p.noStroke();
      p.fill(2, 16, 7);
      p.sphere(s * 0.97, 24, 16);
      p.noFill();
      p.stroke(120, 255, 150);
      p.strokeWeight(1.5);
      p.sphere(s, 16, 12);
      // tilted orbit ring
      p.rotateX(p.HALF_PI * 0.8);
      p.stroke(180, 255, 190);
      p.strokeWeight(2);
      p.beginShape();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * p.TWO_PI;
        p.vertex(Math.cos(a) * s * 1.45, Math.sin(a) * s * 1.45, 0);
      }
      p.endShape();
      p.pop();
    }

    // Shape 3: cube inside a cube
    function cube(s, t) {
      p.push();
      p.noFill();
      p.stroke(120, 255, 150);
      p.strokeWeight(2.5);
      p.box(s * 1.3);
      p.rotateX(t * 0.9);
      p.rotateZ(t * 0.6);
      p.stroke(190, 255, 200);
      p.strokeWeight(1.5);
      p.box(s * 0.75);
      p.rotateY(t * 1.2);
      p.fill(60, 220, 100, 60);
      p.box(s * 0.35);
      p.pop();
    }

    // Old-school TV/VCR On-Screen Display text
    function drawOSD(t) {
      const w = osd.width;
      const h = osd.height;
      const size = Math.max(16, h * 0.035);
      const margin = size * 1.6;

      osd.clear();
      osd.textFont("monospace");
      osd.textSize(size);
      osd.noStroke();
      osd.fill(150, 255, 175);

      // All OSD text sits on the right, because the left holds the title & control card
      const right = w - margin * 2.2;
      osd.textAlign(p.RIGHT, p.TOP);
      osd.text("▶ PLAY", right, margin);
      osd.text(
        "CH 0" + (shape + 1) + "  " + SHAPE_NAMES[shape].toUpperCase(),
        right,
        margin + size * 1.4,
      );

      const seconds = Math.floor(t);
      const tc = [
        Math.floor(seconds / 3600),
        Math.floor(seconds / 60) % 60,
        seconds % 60,
      ]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
      osd.textAlign(p.RIGHT, p.BOTTOM);
      osd.text("SP  " + tc, right, h - margin);

      // Blinking REC
      if (Math.floor(t * 2) % 2 === 0) {
        osd.fill(255, 90, 90);
        osd.text("● REC", right, h - margin - size * 1.4);
      }
    }

    // ---------- Called by the dashboard ----------
    window.SKETCHES[ID] = {
      setMode(m) {
        mode = m;
        if (m === "hidden") p.noLoop();
        else p.loop();
      },
    };
  };

  new p5(sketch, document.getElementById("stage-crt"));
})();
