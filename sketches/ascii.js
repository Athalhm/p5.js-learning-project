/**
 * ASCII ART
 * A photo or the live webcam turned into a grid of text characters.
 *
 * How it works:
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
 */
(function () {
  const ID = "ascii";

  // Ordered DARK to BRIGHT (dark background, so a space = a dark part of the photo)
  const CHARSET = [
    " .:-=+*#%@",
    // Paul Bourke's charset (reversed so it runs dark -> bright)
    "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'. "
      .split("")
      .reverse()
      .join(""),
    " ░▒▓█",
  ];
  const CHARSET_NAMES = ["Standard", "Detailed", "Blocks"];

  const BG = 11; // background color #0b0b0b
  const PREVIEW_COLUMNS = 70; // number of columns in the overview (small panel)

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
    let lines = []; // array of strings, one string per row
    let pixelColors = []; // original color of each character [r,g,b] (for color mode)
    let layout = null; // position & size of the ASCII image on the canvas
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

    // Camera
    let video = null;
    let stream = null;
    let requesting = false;
    let message = "";

    // Capture state: "live" | "revealing" | "shown"
    let phase = "live";
    let frozen = null; // canvas with the captured (cropped, mirrored) camera frame

    let sourceChoice;
    let infoEl;
    let captureBtn;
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

      video = document.createElement("video");
      video.playsInline = true;
      video.muted = true;
      video.style.display = "none";
      document.body.appendChild(video);

      createControls();
      rebuild();
    };

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      rebuild();
    };

    // ---------- Camera ----------
    function cameraReady() {
      return stream && video.readyState >= 2 && video.videoWidth > 0;
    }

    async function startCamera() {
      if (stream || requesting) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        cameraFailed("Browser does not support camera");
        return;
      }
      requesting = true;
      message = "Starting camera…";
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        video.srcObject = stream;
        await video.play();
        message = "";
        // Panel closed while waiting for permission? turn it off again
        if (mode !== "focused" || !settings.useCamera) stopCamera();
        else if (phase === "live") p.loop();
      } catch (err) {
        console.warn("Camera failed:", err);
        stream = null;
        cameraFailed("Camera not available — showing photo");
      } finally {
        requesting = false;
        updateCaptureButton();
      }
    }

    function cameraFailed(text) {
      message = text;
      settings.useCamera = false;
      if (sourceChoice) sourceChoice.setActive(1);
      updateCaptureButton();
      rebuild();
    }

    function stopCamera() {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      if (video) video.srcObject = null;
    }

    // Live camera view: open panel, camera selected, nothing captured
    function liveCamera() {
      return phase === "live" && mode === "focused" && settings.useCamera;
    }

    // Centre crop of the video to 3:4 (portrait) or 4:3 (landscape)
    function cameraCrop() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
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
      if (liveCamera() && cameraReady()) {
        return { src: video, ...cameraCrop(), mirror: true, kind: "Camera" };
      }
      return { src: photo.canvas, sx: 0, sy: 0, sw: photo.width, sh: photo.height, mirror: false, kind: "Photo" };
    }

    // ---------- Image -> text conversion ----------
    function convert(source) {
      const { src, sx, sy, sw, sh, mirror } = source;
      const w = p.width;
      const h = p.height;

      // Image box: in overview only ~1/3 of the screen is visible in the panel.
      // When focused, leave room for the title, the control card and the capture button.
      const focused = mode === "focused";
      const boxW = focused ? Math.max(w * 0.5, w - 680) : (w / 3) * 0.88;
      const boxH = focused ? Math.max(h * 0.5, h - 220) : h * 0.8;

      // Fit the image into the box, keeping its aspect ratio
      const scale = Math.min(boxW / sw, boxH / sh);
      const imageW = sw * scale;
      const imageH = sh * scale;

      const columns = focused ? settings.columns : PREVIEW_COLUMNS;
      const cellWidth = imageW / columns;
      const fontSize = cellWidth / charAspect; // height of 1 character
      const rowCount = Math.max(1, Math.round(imageH / fontSize));

      layout = {
        x: (w - imageW) / 2,
        y: (h - rowCount * fontSize) / 2,
        fontSize,
        cellWidth,
        columns,
        rowCount,
      };

      // Shrink the image: 1 resulting pixel = 1 character
      if (sampler.width !== columns || sampler.height !== rowCount) {
        sampler.width = columns;
        sampler.height = rowCount;
      }
      sctx.save();
      sctx.imageSmoothingQuality = "high";
      if (mirror) sctx.setTransform(-1, 0, 0, 1, columns, 0);
      sctx.drawImage(src, sx, sy, sw, sh, 0, 0, columns, rowCount);
      sctx.restore();
      const px = sctx.getImageData(0, 0, columns, rowCount).data;

      const chars = CHARSET[settings.charset];
      lines = [];
      pixelColors = [];

      for (let y = 0; y < rowCount; y++) {
        let text = "";
        const rowColors = [];
        for (let x = 0; x < columns; x++) {
          const i = (y * columns + x) * 4;
          const r = px[i];
          const g = px[i + 1];
          const b = px[i + 2];

          // Luminance (the human eye is most sensitive to green)
          let v = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          v = (v - 0.5) * settings.contrast + 0.5 + settings.brightness;
          v = p.constrain(v, 0, 1);
          if (settings.invert) v = 1 - v;

          text += chars[Math.round(v * (chars.length - 1))];
          rowColors.push([r, g, b]);
        }
        lines.push(text);
        pixelColors.push(rowColors);
      }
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
        if (cameraReady()) {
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
      setFont();
      for (let y = rowsDrawn; y < target; y++) drawRow(y);
      rowsDrawn = target;

      if (rowsDrawn >= layout.rowCount) {
        p.noLoop();
        if (phase === "revealing") finishCapture();
      }
    };

    function setFont() {
      const ctx = p.drawingContext;
      ctx.font = `${layout.fontSize}px monospace`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
    }

    function drawAllRows() {
      setFont();
      for (let y = 0; y < layout.rowCount; y++) drawRow(y);
      rowsDrawn = layout.rowCount;
    }

    // Uses the canvas's native fillText (same result as p.text(), but faster),
    // which keeps the live camera smooth.
    function drawRow(y) {
      const ctx = p.drawingContext;
      const posY = layout.y + y * layout.fontSize;
      // Block characters may use a fallback font with a different width,
      // so they are drawn one by one to stay aligned to the grid
      if (settings.color || settings.charset === 2) {
        // Color mode: each character gets the color of its original pixel
        if (!settings.color) ctx.fillStyle = "rgb(235,235,235)";
        const row = lines[y];
        for (let x = 0; x < layout.columns; x++) {
          const c = row[x];
          if (c === " ") continue;
          if (settings.color) {
            const [r, g, b] = pixelColors[y][x];
            ctx.fillStyle = `rgb(${r},${g},${b})`;
          }
          ctx.fillText(c, layout.x + x * layout.cellWidth, posY);
        }
      } else {
        // Mono mode: a whole row at once (faster)
        ctx.fillStyle = "rgb(235,235,235)";
        ctx.fillText(lines[y], layout.x, posY);
      }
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
        if (!cameraReady()) return;
        // Freeze the cropped, mirrored camera frame
        const c = cameraCrop();
        frozen = document.createElement("canvas");
        frozen.width = Math.round(c.sw);
        frozen.height = Math.round(c.sh);
        const fctx = frozen.getContext("2d");
        fctx.setTransform(-1, 0, 0, 1, frozen.width, 0);
        fctx.drawImage(video, c.sx, c.sy, c.sw, c.sh, 0, 0, frozen.width, frozen.height);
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
      if (!captureBtn) return;
      const label = captureBtn.querySelector("span");
      if (phase === "shown") label.textContent = "Take another";
      else label.textContent = settings.useCamera ? "Take photo" : "Save photo";
      captureBtn.disabled = phase === "revealing";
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
          startCamera();
        } else {
          stopCamera();
        }
        rebuild();
      });
      UI.choice(box, ["Landscape", "Portrait"], 0, (i) => {
        settings.portrait = i === 1;
        rebuild();
      });

      // Hidden file input for changing the photo
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.hidden = true;
      box.appendChild(input);
      input.addEventListener("change", () => {
        const file = input.files[0];
        if (!file) return;
        const url = URL.createObjectURL(file);
        p.loadImage(url, (img) => {
          photo = img;
          URL.revokeObjectURL(url);
          // A new photo means photo mode
          settings.useCamera = false;
          sourceChoice.setActive(1);
          stopCamera();
          message = "";
          resetCapture();
          rebuild();
        });
        input.value = "";
      });

      UI.button(box, "Change photo", () => input.click());
      UI.button(box, "Save TXT", () => p.saveStrings(lines, "ascii-art", "txt"));
      infoEl = UI.info(box, "<b>S</b> take photo");

      // Big bottom-center button: "Take photo" / "Save photo" / "Take another"
      captureBtn = document.getElementById("capture-ascii");
      captureBtn.addEventListener("click", () => {
        if (phase === "shown") takeAnother();
        else capture();
      });
      updateCaptureButton();
    }

    /** Saves only the ASCII image area (plus a small margin), not the whole screen. */
    function savePNG() {
      if (!layout) return;
      const PAD = 12; // glyphs (blocks, bold) can overhang their cell a little
      const x0 = Math.max(0, layout.x - PAD);
      const y0 = Math.max(0, layout.y - PAD);
      const x1 = Math.min(p.width, layout.x + layout.columns * layout.cellWidth + PAD);
      const y1 = Math.min(p.height, layout.y + layout.rowCount * layout.fontSize + PAD);

      // Copy at device resolution so the file is as sharp as the screen
      const d = p.pixelDensity();
      const sx = Math.floor(x0 * d);
      const sy = Math.floor(y0 * d);
      const sw = Math.ceil((x1 - x0) * d);
      const sh = Math.ceil((y1 - y0) * d);

      const out = document.createElement("canvas");
      out.width = sw;
      out.height = sh;
      out.getContext("2d").drawImage(p.canvas, sx, sy, sw, sh, 0, 0, sw, sh);
      p.saveCanvas(out, "ascii-art", "png");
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
          if (settings.useCamera) startCamera();
          rebuild();
          return;
        }
        // The camera is only on while the panel is open
        stopCamera();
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
