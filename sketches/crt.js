/**
 * ANALOG CRT OBJECT
 * A spinning 3D object (green phosphor vector style), the webcam or a photo,
 * shown on a tube TV (CRT) using filter shaders.
 *
 * Every frame:
 *   1. Draw the source on the WEBGL canvas: grid floor + 3D object, or the camera / photo.
 *   2. Optional "Phosphor" filter: the picture becomes a grid of soft green dashes.
 *   3. Draw the OSD text (CH, PLAY, timecode) from a 2D buffer on top.
 *   4. p.filter(crtShader) -> curved screen, scanlines, color aberration, noise, etc.
 *
 * Take photo freezes the finished frame, plays a quick TV snap (squeeze to a line and back)
 * and saves the PNG when it ends.
 *
 * Controls (when the panel is open): effect sliders, shape, source, filter,
 * change photo, keys 1/2/3 switch shape, drag the mouse to rotate the object,
 * S takes a photo.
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

  const SHAPE_NAMES = ["Torus Knot", "Globe", "Cube"];
  const SOURCE_NAMES = ["Object", "Camera", "Photo"];

  const CAPTURE_MS = 300; // TV snap after Take photo (squeeze to a line, open again)
  const RESUME_MS = 300; // static burst after Take another

  const sketch = (p) => {
    let crtShader;
    let gridShader;
    let osd; // 2D buffer for the On-Screen Display text
    let srcG; // 2D buffer the camera / photo is drawn into (uploaded as a texture)
    let photo;
    let mode = "overview";

    let shape = 0; // index into SHAPE_NAMES
    let rotX = -0.3;
    let rotY = 0;
    let velX = 0.003;
    let velY = 0.01;
    let drag = null;
    let scale = 1; // animated so the object fits both the small panel and full screen

    const effects = { curve: 1, scan: 0.8, noise: 0.6, aberr: 1, grid: 9 };
    const settings = { source: 0, phosphor: false };

    // Camera
    let video = null;
    let stream = null;
    let requesting = false;
    let message = "";

    // Capture state: "live" | "capturing" | "shown" | "resuming"
    let phase = "live";
    let phaseStart = 0;
    let captureRequested = false;
    let frozen = null; // p5.Image of the finished frame

    let shapeChoice;
    let sourceChoice;
    let captureBtn;

    p.preload = () => {
      photo = p.loadImage("assets/photo.jpg");
    };

    p.setup = () => {
      p.pixelDensity(1); // the CRT look doesn't need retina, and it is lighter
      const c = p.createCanvas(p.windowWidth, p.windowHeight, p.WEBGL);
      crtShader = p.createFilterShader(CRT_FRAG);
      gridShader = p.createFilterShader(GRID_FRAG);
      createBuffers();
      attachDrag(c.elt);

      video = document.createElement("video");
      video.playsInline = true;
      video.muted = true;
      video.style.display = "none";
      document.body.appendChild(video);

      createControls();
    };

    function createBuffers() {
      osd = p.createGraphics(p.width, p.height);
      osd.pixelDensity(1);
      // Half resolution is plenty for a 640×480 camera on a CRT
      srcG = p.createGraphics(Math.ceil(p.width / 2), Math.ceil(p.height / 2));
      srcG.pixelDensity(1);
    }

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      osd.remove();
      srcG.remove();
      createBuffers();
    };

    // ---------- Camera ----------
    function cameraReady() {
      return stream && video.readyState >= 2 && video.videoWidth > 0;
    }

    async function startCamera() {
      if (stream || requesting) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        cameraFailed("NO CAMERA SUPPORT");
        return;
      }
      requesting = true;
      message = "STARTING CAMERA…";
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        video.srcObject = stream;
        await video.play();
        message = "";
        // Panel closed or source changed while waiting for permission? turn it off again
        if (mode !== "focused" || settings.source !== 1) stopCamera();
      } catch (err) {
        console.warn("Camera failed:", err);
        stream = null;
        cameraFailed("NO CAMERA - SHOWING PHOTO");
      } finally {
        requesting = false;
      }
    }

    function cameraFailed(text) {
      message = text;
      setSource(2);
    }

    function stopCamera() {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      if (video) video.srcObject = null;
    }

    function setSource(i) {
      settings.source = i;
      if (sourceChoice) sourceChoice.setActive(i);
      if (i === 1) {
        message = "";
        if (mode === "focused") startCamera();
      } else {
        stopCamera();
      }
    }

    // What is on screen: the overview always shows the object with the plain CRT look
    function activeSource() {
      return mode === "focused" ? settings.source : 0;
    }
    function phosphorOn() {
      return mode === "focused" && settings.phosphor;
    }

    // ---------- Mouse drag to rotate the object ----------
    function attachDrag(el) {
      el.style.touchAction = "none";
      el.addEventListener("pointerdown", (e) => {
        if (mode !== "focused" || activeSource() !== 0 || phase !== "live")
          return;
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
      UI.slider(
        box,
        "Grid size",
        4,
        16,
        effects.grid,
        1,
        (v) => (effects.grid = v),
      );

      shapeChoice = UI.choice(box, SHAPE_NAMES, shape, (i) => {
        shape = i;
        if (settings.source !== 0) setSource(0);
      });
      sourceChoice = UI.choice(box, SOURCE_NAMES, settings.source, (i) =>
        setSource(i),
      );
      UI.choice(
        box,
        ["CRT", "Phosphor"],
        0,
        (i) => (settings.phosphor = i === 1),
      );

      // Hidden file input for loading your own photo
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.hidden = true;
      box.appendChild(input);
      input.addEventListener("change", () => {
        const file = input.files[0];
        input.value = "";
        if (!file) return;
        const url = URL.createObjectURL(file);
        p.loadImage(url, (img) => {
          URL.revokeObjectURL(url);
          photo = img;
          message = "";
          setSource(2); // a new photo means photo mode
          if (phase === "shown") resetCapture();
        });
      });
      UI.button(box, "Change photo", () => input.click());

      UI.info(
        box,
        "Drag to rotate · keys <b>1–3</b> shape · <b>S</b> take photo",
      );

      // Big bottom-center button: "Take photo" / "Take another"
      captureBtn = document.getElementById("capture-crt");
      captureBtn.addEventListener("click", () => {
        if (phase === "live") capture();
        else if (phase === "shown") takeAnother();
      });
      updateCaptureButton();
    }

    // ---------- Capture ----------
    function capture() {
      if (phase !== "live" || mode !== "focused") return;
      message = ""; // keep status text out of the photo
      captureRequested = true; // grabbed at the end of the next frame
    }

    function takeAnother() {
      if (phase !== "shown") return;
      frozen = null;
      setPhase("resuming");
    }

    function resetCapture() {
      captureRequested = false;
      frozen = null;
      setPhase("live");
    }

    function setPhase(next) {
      phase = next;
      phaseStart = p.millis();
      updateCaptureButton();
    }

    function updateCaptureButton() {
      if (!captureBtn) return;
      captureBtn.querySelector("span").textContent =
        phase === "shown" ? "Take another" : "Take photo";
      captureBtn.disabled = phase === "capturing" || phase === "resuming";
    }

    function savePhoto() {
      if (frozen) p.saveCanvas(frozen.canvas, "analog-crt", "png");
    }

    p.keyPressed = () => {
      if (window.DASHBOARD.focused !== ID) return;
      if (["1", "2", "3"].includes(p.key)) {
        shape = Number(p.key) - 1;
        shapeChoice.setActive(shape);
        if (settings.source !== 0) setSource(0);
      }
      if (p.key === "s" || p.key === "S") {
        if (phase === "live") capture();
        else if (phase === "shown") savePhoto();
      }
    };

    // ---------- Drawing ----------
    p.draw = () => {
      if (phase === "capturing" || phase === "shown") {
        drawFrozen();
        return;
      }

      const t = p.millis() / 1000;
      const w = p.width;
      const h = p.height;

      p.background(2, 10, 5);
      const source = activeSource();
      if (source === 0) drawObjectScene(t);
      else drawImageSource(source);

      // Phosphor grid comes before the OSD so the text stays readable
      if (phosphorOn()) {
        gridShader.setUniform("uCell", [effects.grid, effects.grid * 1.8]);
        p.filter(gridShader);
      }

      // OSD is drawn in front: clear the depth buffer first so nothing can cover it
      drawOSD(t, source);
      p.drawingContext.clear(p.drawingContext.DEPTH_BUFFER_BIT);
      p.image(osd, -w / 2, -h / 2, w, h);

      // After "Take another": a short burst of static
      let noise = effects.noise;
      if (phase === "resuming") {
        const k = Math.min(1, (p.millis() - phaseStart) / RESUME_MS);
        noise += 5 * (1 - k);
        if (k >= 1) setPhase("live");
      }

      // CRT effect over the whole canvas
      crtShader.setUniform("uTime", t);
      crtShader.setUniform("uCurve", effects.curve);
      // The grid is its own pixel pattern: tone down the RGB mask and color fringes
      crtShader.setUniform("uScan", effects.scan * (phosphorOn() ? 0.15 : 1));
      crtShader.setUniform("uNoise", noise);
      crtShader.setUniform("uAberr", effects.aberr * (phosphorOn() ? 0.35 : 1));
      p.filter(crtShader);

      if (captureRequested) {
        captureRequested = false;
        frozen = p.get(); // the finished frame, with every effect
        setPhase("capturing");
      }
    };

    function drawObjectScene(t) {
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

      drawFloor(t, scale);

      p.push();
      p.translate(0, -scale * 0.1, 0);
      p.rotateX(rotX);
      p.rotateY(rotY);
      if (shape === 0) torusKnot(scale, t);
      else if (shape === 1) globe(scale);
      else cube(scale, t);
      p.pop();
    }

    // Camera or photo, cover-fitted to the whole screen (the CRT curve trims the edges)
    function drawImageSource(source) {
      const useVideo = source === 1;
      if (useVideo && !cameraReady()) return; // still starting: dark screen + OSD message

      const src = useVideo ? video : photo.canvas;
      const sw = useVideo ? video.videoWidth : photo.width;
      const sh = useVideo ? video.videoHeight : photo.height;
      const gw = srcG.width;
      const gh = srcG.height;
      const k = Math.max(gw / sw, gh / sh);
      const dw = sw * k;
      const dh = sh * k;

      const ctx = srcG.drawingContext;
      ctx.save();
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, gw, gh);
      if (useVideo) ctx.setTransform(-1, 0, 0, 1, gw, 0); // mirror like a selfie
      ctx.drawImage(src, (gw - dw) / 2, (gh - dh) / 2, dw, dh);
      ctx.restore();

      p.image(srcG, -p.width / 2, -p.height / 2, p.width, p.height);
    }

    // Frozen photo + the TV snap: the picture collapses into a bright line
    // (like an old TV switching off) and springs open again.
    function drawFrozen() {
      const w = p.width;
      const h = p.height;
      const t = p.millis() - phaseStart;
      const gl = p.drawingContext;

      p.background(0);
      p.noStroke();

      // Every timing is a fraction of CAPTURE_MS, so changing it changes the whole animation
      const COLLAPSE = 0.35; // 0 → 35%: squeeze, accelerating
      const HOLD = 0.45; //    35 → 45%: thin bright line
      let squeeze = 1;
      let flash = 0;
      if (phase === "capturing") {
        const u = Math.min(1, t / CAPTURE_MS);
        if (u < COLLAPSE) {
          const k = u / COLLAPSE;
          squeeze = 1 - 0.99 * k * k * k; // ease-in: slow start, snaps shut
        } else if (u < HOLD) {
          squeeze = 0.01;
        } else {
          const k = (u - HOLD) / (1 - HOLD);
          squeeze = 0.01 + 0.99 * (1 - Math.pow(1 - k, 3)); // ease-out: springs open, settles
        }
        // A light flash right away, so the press feels instant
        flash = 0.5 * Math.pow(Math.max(0, 1 - u / 0.2), 2);
      }

      const ih = Math.max(2, h * squeeze);
      p.image(frozen, -w / 2, -ih / 2, w, ih);

      // The squeezed picture glows brighter, ending in a bright phosphor line
      const glowAmt = 1 - squeeze;
      if (glowAmt > 0.02) {
        gl.clear(gl.DEPTH_BUFFER_BIT);
        p.fill(210, 255, 225, 200 * glowAmt * glowAmt);
        p.rect(-w / 2, -ih / 2, w, ih);
        p.fill(230, 255, 240, 255 * glowAmt);
        p.rect(-w / 2, -2, w, 4);
      }

      if (flash > 0) {
        gl.clear(gl.DEPTH_BUFFER_BIT);
        p.fill(235, 255, 240, 255 * flash);
        p.rect(-w / 2, -h / 2, w, h);
      }

      if (phase === "capturing" && t >= CAPTURE_MS) {
        setPhase("shown");
        savePhoto();
      }
    }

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
    function drawOSD(t, source) {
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
      const channel =
        source === 0
          ? "CH 0" + (shape + 1) + "  " + SHAPE_NAMES[shape].toUpperCase()
          : source === 1
            ? "CH 04  CAMERA"
            : "CH 05  PHOTO";
      osd.text(channel, right, margin + size * 1.4);

      // Status message (camera starting / not available), top center
      if (message && mode === "focused") {
        osd.textAlign(p.CENTER, p.TOP);
        osd.text(message, w / 2, margin);
        osd.textAlign(p.RIGHT, p.TOP);
      }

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
        if (m === "focused") {
          if (settings.source === 1) startCamera();
        } else {
          // The camera is only on while the panel is open
          stopCamera();
          resetCapture();
        }
        if (m === "hidden") p.noLoop();
        else p.loop();
      },
    };
  };

  new p5(sketch, document.getElementById("stage-crt"));
})();
