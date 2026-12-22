/**
 * ASCII ART
 * A photo or the live webcam turned into a grid of text characters.
 *
 * How it works (details in sketches/ascii/convert.js):
 *   1. The image is shrunk to a columns × rows grid (1 pixel = 1 character).
 *   2. Each pixel's brightness (luminance) is computed, then contrast & brightness are applied.
 *   3. Brightness is mapped to a character: dark = sparse (" ."), bright = dense ("#@").
 *   4. Characters are drawn in a monospace font, row by row ("typing" effect).
 *
 * Camera: while the panel is open the webcam is shown as live ASCII, cropped to
 * portrait (3:4) or landscape (4:3). "Take photo" freezes the frame, plays the
 * row-by-row reveal and saves the PNG when the reveal finishes.
 *
 * Controls (when the panel is open): columns, contrast, brightness, character set,
 * mono/color, invert, camera/photo, portrait/landscape, change photo, save TXT.
 * Key S = take photo.
 *
 * Files:
 *   sketches/ascii/convert.js  image -> text conversion, row drawing, PNG crop
 *   sketches/ascii/ascii.js    this file: sources, reveal, capture, controls, dashboard hook
 *   js/camera.js, js/photo-input.js  shared camera + "Change photo" helpers
 */
(function () {
  const ID = "ascii";
  const { CHARSET_NAMES, convert: convertImage, setFont, drawRow, cropToArt } = window.ASCII;

  const BG = 11; // background color #0b0b0b

  const sketch = (p) => {
    let photo;
    let mode = "overview";

    const settings = {
      columns: 100,
      contrast: 1.2,
      brightness: 0,
      charset: 0,
      color: false,
      invert: false,
      useCamera: true,
      portrait: false,
    };

    // Conversion result
    let art = null; // { lines, pixelColors, layout } from convert.js
    let layout = null; // position & size of the ASCII image on the canvas (= art.layout)
    let charAspect = 0.6; // monospace character width / height (measured in setup)

    // Reveal animation (rows appear one by one), time-based
    // so it takes the same time on fast and slow computers
    const REVEAL_DURATION = 1000; // ms
    let revealStartedAt = 0;
    let rowsDrawn = 0;

    // Small canvas for sampling: the image is shrunk to columns × rows,
    // so 1 pixel = 1 character
    const sampler = document.createElement("canvas");
    const sctx = sampler.getContext("2d", { willReadFrequently: true });

    let message = "";

    // Shared camera helper (js/camera.js); created right away because the
    // dashboard may call setMode() before setup() has run
    const cam = Camera.create({
      isWanted: () => mode === "focused" && settings.useCamera,
      onStatus: () => (message = "Starting camera…"),
      onReady: (wanted) => {
        message = "";
        if (wanted && phase === "live") p.loop();
        updateCaptureButton();
      },
      onFail: (reason) =>
        cameraFailed(
          reason === "unsupported" ? "Browser does not support camera" : "Camera not available — showing photo",
        ),
    });

    // Capture state: "live" | "revealing" | "shown"
    let phase = "live";
    let frozen = null; // canvas with the captured (cropped, mirrored) camera frame

    let sourceChoice;
    let infoEl;
    let captureBtn;
    let flip; // round front/back camera button (mobile)
    let infoDirty = true; // refresh the live info line on the next frame

    p.preload = () => {
      photo = p.loadImage("assets/photo.jpg");
    };

    p.setup = () => {
      p.createCanvas(p.windowWidth, p.windowHeight);
      p.textFont("monospace");
      p.textAlign(p.LEFT, p.TOP);
      p.noStroke();

      // Measure the width:height ratio of the monospace font in this browser
      p.textSize(100);
      charAspect = p.textWidth("M") / 100;

      createControls();
      rebuild();
    };

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      rebuild();
    };

    // ---------- Sources ----------
    function cameraFailed(text) {
      message = text;
      settings.useCamera = false;
      if (sourceChoice) sourceChoice.setActive(1);
      updateCaptureButton();
      rebuild();
    }

    // Live camera view: open panel, camera selected, nothing captured
    function liveCamera() {
      return phase === "live" && mode === "focused" && settings.useCamera;
    }

    // Centre crop of the video to 3:4 (portrait) or 4:3 (landscape)
    function cameraCrop() {
      const vw = cam.video.videoWidth;
      const vh = cam.video.videoHeight;
      const target = settings.portrait ? 3 / 4 : 4 / 3;
      let sw = vw;
      let sh = vh;
      if (vw / vh > target) sw = vh * target;
      else sh = vw / target;
      return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh };
    }

    /** The image to convert right now, with its crop. */
    function currentSource() {
      if (frozen) {
        return { src: frozen, sx: 0, sy: 0, sw: frozen.width, sh: frozen.height, mirror: false, kind: "Camera" };
      }
      if (liveCamera() && cam.ready()) {
        return { src: cam.video, ...cameraCrop(), mirror: Camera.mirrored(), kind: "Camera" };
      }
      return { src: photo.canvas, sx: 0, sy: 0, sw: photo.width, sh: photo.height, mirror: false, kind: "Photo" };
    }

    function convert(source) {
      art = convertImage(p, source, { focused: mode === "focused", settings, charAspect, sctx });
      layout = art.layout;
    }

    // ---------- Drawing ----------
    function startReveal() {
      rowsDrawn = 0;
      revealStartedAt = p.millis();
      p.background(BG);
      drawMessage();
      p.loop();
    }

    p.draw = () => {
      // Live camera: convert every frame and draw all rows at once
      if (liveCamera()) {
        p.background(BG);
        if (cam.ready()) {
          convert(currentSource());
          drawAllRows();
          if (infoEl && (infoDirty || p.frameCount % 15 === 0)) {
            infoDirty = false;
            updateInfo(`Camera · ${layout.columns}×${layout.rowCount} · ${Math.round(p.frameRate())} fps`);
          }
        }
        drawMessage();
        return;
      }

      if (!layout) return;

      // Add new rows based on elapsed time (earlier rows are not cleared)
      const progress = Math.min(1, (p.millis() - revealStartedAt) / REVEAL_DURATION);
      const target = Math.ceil(layout.rowCount * progress);
      setFont(p.drawingContext, layout);
      for (let y = rowsDrawn; y < target; y++) drawRow(p.drawingContext, art, y, settings);
      rowsDrawn = target;

      if (rowsDrawn >= layout.rowCount) {
        p.noLoop();
        if (phase === "revealing") finishCapture();
      }
    };

    function drawAllRows() {
      const ctx = p.drawingContext;
      setFont(ctx, layout);
      for (let y = 0; y < layout.rowCount; y++) drawRow(ctx, art, y, settings);
      rowsDrawn = layout.rowCount;
    }

    function drawMessage() {
      if (!message || mode !== "focused") return;
      p.push();
      p.textFont("system-ui");
      p.textSize(15);
      p.textAlign(p.CENTER, p.CENTER);
      const tw = p.textWidth(message) + 32;
      p.fill(255, 40);
      p.rect(p.width / 2 - tw / 2, 24, tw, 36, 18);
      p.fill(255);
      p.text(message, p.width / 2, 42);
      p.pop();
    }

    function updateInfo(status) {
      if (infoEl) infoEl.innerHTML = `${status}<br><b>S</b> ${phase === "shown" ? "save again" : "take photo"}`;
    }

    // Re-convert + reveal animation (used when changing charset/mode/photo)
    function rebuild() {
      if (liveCamera()) {
        infoDirty = true;
        p.loop(); // the live view picks up the new settings on the next frame
        return;
      }
      const source = currentSource();
      convert(source);
      updateInfo(`${source.kind} · ${layout.columns}×${layout.rowCount} · static`);
      startReveal();
    }

    // While dragging a slider there is no animation: draw every row at once
    function rebuildInstant() {
      if (liveCamera()) return; // already redrawn every frame
      if (phase === "revealing") {
        rebuild(); // keep the reveal (and its auto-save) going
        return;
      }
      const source = currentSource();
      convert(source);
      updateInfo(`${source.kind} · ${layout.columns}×${layout.rowCount} · static`);
      p.background(BG);
      drawAllRows();
      drawMessage();
      p.noLoop();
    }

    // ---------- Capture ----------
    function capture() {
      if (phase !== "live" || mode !== "focused") return;

      if (settings.useCamera) {
        if (!cam.ready()) return;
        // Freeze the cropped camera frame (mirrored for the front camera)
        const c = cameraCrop();
        frozen = document.createElement("canvas");
        frozen.width = Math.round(c.sw);
        frozen.height = Math.round(c.sh);
        const fctx = frozen.getContext("2d");
        if (Camera.mirrored()) fctx.setTransform(-1, 0, 0, 1, frozen.width, 0);
        fctx.drawImage(cam.video, c.sx, c.sy, c.sw, c.sh, 0, 0, frozen.width, frozen.height);
      }

      phase = "revealing";
      updateCaptureButton();
      rebuild();
    }

    function finishCapture() {
      // Don't bake the status message into the saved image
      if (message) {
        message = "";
        p.background(BG);
        drawAllRows();
      }
      savePNG();
      // A camera photo stays on screen until "Take another"; a photo goes back to normal
      phase = frozen ? "shown" : "live";
      updateCaptureButton();
      updateInfo(`Saved <b>ascii-art.png</b>`);
    }

    function takeAnother() {
      if (phase !== "shown") return;
      frozen = null;
      phase = "live";
      updateCaptureButton();
      rebuild();
    }

    function resetCapture() {
      frozen = null;
      phase = "live";
      updateCaptureButton();
    }

    function updateCaptureButton() {
      if (flip) flip.setVisible(settings.useCamera && phase === "live");
      if (!captureBtn) return;
      const label = captureBtn.querySelector("span");
      if (phase === "shown") label.textContent = "Take another";
      else label.textContent = settings.useCamera ? "Take photo" : "Save photo";
      captureBtn.disabled = phase === "revealing";
    }

    /** Saves only the ASCII image area (plus a small margin), not the whole screen. */
    function savePNG() {
      if (!layout) return;
      p.saveCanvas(cropToArt(p, layout), "ascii-art", "png");
    }

    // ---------- HTML control panel ----------
    function createControls() {
      const box = document.getElementById("controls-ascii");
      UI.slider(box, "Columns", 40, 200, settings.columns, 5, (v) => {
        settings.columns = v;
        rebuildInstant();
      });
      UI.slider(box, "Contrast", 0.5, 3, settings.contrast, 0.1, (v) => {
        settings.contrast = v;
        rebuildInstant();
      });
      UI.slider(box, "Brightness", -0.5, 0.5, settings.brightness, 0.1, (v) => {
        settings.brightness = v;
        rebuildInstant();
      });
      UI.choice(box, CHARSET_NAMES, settings.charset, (i) => {
        settings.charset = i;
        rebuild();
      });
      UI.choice(box, ["Mono", "Color"], 0, (i) => {
        settings.color = i === 1;
        rebuild();
      });
      UI.choice(box, ["Normal", "Invert"], 0, (i) => {
        settings.invert = i === 1;
        rebuild();
      });

      sourceChoice = UI.choice(box, ["Camera", "Photo"], 0, (i) => {
        settings.useCamera = i === 0;
        resetCapture();
        if (settings.useCamera) {
          message = "";
          cam.start();
        } else {
          cam.stop();
        }
        rebuild();
      });
      UI.choice(box, ["Landscape", "Portrait"], 0, (i) => {
        settings.portrait = i === 1;
        rebuild();
      });

      UI.photoButton(box, p, (img) => {
        photo = img;
        // A new photo means photo mode
        settings.useCamera = false;
        sourceChoice.setActive(1);
        cam.stop();
        message = "";
        resetCapture();
        rebuild();
      });
      UI.button(box, "Save TXT", () => p.saveStrings(art.lines, "ascii-art", "txt"));
      infoEl = UI.info(box, "<b>S</b> take photo");

      // Big bottom-center button: "Take photo" / "Save photo" / "Take another"
      flip = UI.cameraFlipButton(ID);
      captureBtn = document.getElementById("capture-ascii");
      captureBtn.addEventListener("click", () => {
        if (phase === "shown") takeAnother();
        else capture();
      });
      updateCaptureButton();
    }

    p.keyPressed = () => {
      if (window.DASHBOARD.focused !== ID) return;
      if (p.key === "s" || p.key === "S") {
        if (phase === "shown") savePNG();
        else capture();
      }
    };

    // ---------- Called by the dashboard ----------
    window.SKETCHES[ID] = {
      setMode(m) {
        const previous = mode;
        mode = m;
        if (m === "focused") {
          if (settings.useCamera) cam.start();
          rebuild();
          return;
        }
        // The camera is only on while the panel is open
        cam.stop();
        resetCapture();
        if (m === "hidden") {
          p.noLoop();
          return;
        }
        // The image size differs between overview & focused -> convert again
        if (previous !== m) rebuild();
      },
    };
  };

  new p5(sketch, document.getElementById("stage-ascii"));
})();
