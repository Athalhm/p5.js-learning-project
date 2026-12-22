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
 *
 * Files:
 *   sketches/crt/shaders.js  CRT + Phosphor Grid GLSL shaders
 *   sketches/crt/scene.js    grid floor + 3D shapes
 *   sketches/crt/osd.js      on-screen display text
 *   sketches/crt/crt.js      this file: sources, capture, controls, dashboard hook
 *   js/camera.js, js/photo-input.js  shared camera + "Change photo" helpers
 */
(function () {
  const ID = "crt";
  const { CRT_FRAG, GRID_FRAG } = window.CRT.shaders;
  const { SHAPE_NAMES, drawScene } = window.CRT.scene;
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

    let message = "";

    // Shared camera helper (js/camera.js); created right away because the
    // dashboard may call setMode() before setup() has run
    const cam = Camera.create({
      // Panel closed or source changed while waiting for permission?
      isWanted: () => mode === "focused" && settings.source === 1,
      onStatus: () => (message = "STARTING CAMERA…"),
      onReady: () => (message = ""),
      onFail: (reason) =>
        cameraFailed(reason === "unsupported" ? "NO CAMERA SUPPORT" : "NO CAMERA - SHOWING PHOTO"),
    });

    // Capture state: "live" | "capturing" | "shown" | "resuming"
    let phase = "live";
    let phaseStart = 0;
    let captureRequested = false;
    let frozen = null; // p5.Image of the finished frame

    let shapeChoice;
    let sourceChoice;
    let captureBtn;
    let flip; // round front/back camera button (mobile)

    p.preload = () => {
      photo = p.loadImage("assets/crt-photo.jpg");
    };

    p.setup = () => {
      p.pixelDensity(1); // the CRT look doesn't need retina, and it is lighter
      const c = p.createCanvas(p.windowWidth, p.windowHeight, p.WEBGL);
      crtShader = p.createFilterShader(CRT_FRAG);
      gridShader = p.createFilterShader(GRID_FRAG);
      createBuffers();
      attachDrag(c.elt);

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

    // ---------- Sources ----------
    function cameraFailed(text) {
      message = text;
      setSource(2);
    }

    function setSource(i) {
      settings.source = i;
      if (sourceChoice) sourceChoice.setActive(i);
      if (i === 1) {
        message = "";
        if (mode === "focused") cam.start();
      } else {
        cam.stop();
      }
      updateCaptureButton();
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
        if (mode !== "focused" || activeSource() !== 0 || phase !== "live") return;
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
      UI.slider(box, "Screen curve", 0, 2, effects.curve, 0.1, (v) => (effects.curve = v));
      UI.slider(box, "Scanlines", 0, 1, effects.scan, 0.1, (v) => (effects.scan = v));
      UI.slider(box, "Noise & glitch", 0, 2, effects.noise, 0.1, (v) => (effects.noise = v));
      UI.slider(box, "Color aberration", 0, 3, effects.aberr, 0.1, (v) => (effects.aberr = v));
      UI.slider(box, "Grid size", 4, 16, effects.grid, 1, (v) => (effects.grid = v));

      shapeChoice = UI.choice(box, SHAPE_NAMES, shape, (i) => {
        shape = i;
        if (settings.source !== 0) setSource(0);
      });
      sourceChoice = UI.choice(box, SOURCE_NAMES, settings.source, (i) => setSource(i));
      UI.choice(box, ["CRT", "Phosphor"], 0, (i) => (settings.phosphor = i === 1));

      UI.photoButton(box, p, (img) => {
        photo = img;
        message = "";
        setSource(2); // a new photo means photo mode
        if (phase === "shown") resetCapture();
      });

      UI.info(box, "Drag to rotate · keys <b>1–3</b> shape · <b>S</b> take photo");

      // Big bottom-center button: "Take photo" / "Take another"
      flip = UI.cameraFlipButton(ID);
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
      if (flip) flip.setVisible(settings.source === 1 && phase === "live");
      if (!captureBtn) return;
      captureBtn.querySelector("span").textContent = phase === "shown" ? "Take another" : "Take photo";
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
      const channel =
        source === 0
          ? "CH 0" + (shape + 1) + "  " + SHAPE_NAMES[shape].toUpperCase()
          : source === 1
            ? "CH 04  CAMERA"
            : "CH 05  PHOTO";
      window.CRT.drawOSD(p, osd, { t, channel, message: mode === "focused" ? message : "" });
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
      // (mobile: panels are stacked, so the visible part is a full-width band)
      const band = window.DASHBOARD.isStacked() ? Math.min(w, h / 3) : Math.min(w / 3, h);
      const target = mode === "focused" ? Math.min(w, h) * 0.26 : band * 0.34;
      scale = p.lerp(scale, target, 0.08);

      // Rotation: after a drag the speed slowly returns to normal
      if (!drag) {
        velY = p.lerp(velY, 0.01, 0.03);
        velX = p.lerp(velX, 0.003, 0.03);
        rotY += velY;
        rotX += velX;
      }

      drawScene(p, t, { shape, scale, rotX, rotY });
    }

    // Camera or photo, cover-fitted to the whole screen (the CRT curve trims the edges)
    function drawImageSource(source) {
      const useVideo = source === 1;
      if (useVideo && !cam.ready()) return; // still starting: dark screen + OSD message

      const video = cam.video;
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
      // mirror like a selfie (front camera only; the back camera shows the world as it is)
      if (useVideo && Camera.mirrored()) ctx.setTransform(-1, 0, 0, 1, gw, 0);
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

    // ---------- Called by the dashboard ----------
    window.SKETCHES[ID] = {
      setMode(m) {
        mode = m;
        if (m === "focused") {
          if (settings.source === 1) cam.start();
        } else {
          // The camera is only on while the panel is open
          cam.stop();
          resetCapture();
        }
        if (m === "hidden") p.noLoop();
        else p.loop();
      },
    };
  };

  new p5(sketch, document.getElementById("stage-crt"));
})();
