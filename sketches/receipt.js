/**
 * RECEIPT BARCODE FILTER
 * Port of the "receipt-image-processing" sketch (vjthlk, inspired by @samdape)
 * into a realtime camera filter.
 *
 * Same core idea as the reference code:
 *   - The image is split into a cols × rows grid. rows = cols * height / width / 2
 *     (each cell is twice as tall as it is wide).
 *   - Each cell's brightness is taken: (r+g+b) / (3*255) * brightness.
 *   - Brightness picks one of the Unicode block characters
 *     █ ▉ ▊ ▋ ▌ ▍ ▎ ▏ (space) — the brighter, the thinner the block.
 *   - Characters are drawn with textSize = cellWidth * spacing, so the blocks
 *     touch each other and form vertical lines like a barcode/receipt.
 *
 * Difference: the image source is the webcam, every frame (while the panel is open).
 * In the overview (small panel) a photo is used as a preview.
 */
(function () {
  const ID = "receipt";

  // Unicode block levels (darkest -> lightest), same as the reference
  const BLOCKS = ["\u2588", "\u2589", "\u258A", "\u258B", "\u258C", "\u258D", "\u258E", "\u258F", " "];

  const BG = "#B9BFC8";
  const PREVIEW_COLUMNS = 90;
  // The preview photo is quite dark, so the dashboard uses a higher brightness.
  // When the panel is open, the Brightness slider is used (default 1.1 like the reference).
  const PREVIEW_BRIGHTNESS = 2.0;

  const sketch = (p) => {
    let photo;
    let mode = "overview";

    const settings = {
      brightness: 1.1,
      resolution: 120,
      spacing: 2.1,
      useCamera: true,
      mirror: true,
    };

    // Camera
    let video = null;
    let stream = null;
    let requesting = false;
    let message = "";

    // Small canvas for sampling: the source is shrunk to cols × rows,
    // so 1 pixel = 1 cell. Much faster than reading pixels one by one.
    const sampler = document.createElement("canvas");
    const sctx = sampler.getContext("2d", { willReadFrequently: true });

    let sourceChoice;
    let mirrorChoice;
    let infoEl;

    p.preload = () => {
      photo = p.loadImage("assets/receipt.jpg");
    };

    p.setup = () => {
      p.createCanvas(p.windowWidth, p.windowHeight);
      p.textFont("monospace");
      p.textAlign(p.LEFT, p.TOP);
      p.noStroke();

      video = document.createElement("video");
      video.playsInline = true;
      video.muted = true;
      video.style.display = "none";
      document.body.appendChild(video);

      createControls();
      p.noLoop(); // a still photo only needs to be drawn once
    };

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      p.redraw();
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
      p.redraw();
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
        else p.loop();
      } catch (err) {
        console.warn("Camera failed:", err);
        stream = null;
        cameraFailed("Camera not available — showing photo");
      } finally {
        requesting = false;
      }
    }

    function cameraFailed(text) {
      message = text;
      settings.useCamera = false;
      if (sourceChoice) sourceChoice.setActive(1);
      p.noLoop();
      p.redraw();
    }

    function stopCamera() {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      if (video) video.srcObject = null;
    }

    // ---------- Drawing ----------
    p.draw = () => {
      p.background(BG);

      // Pick the source: webcam (once ready) or photo
      const useVideo = cameraReady();
      const source = useVideo ? video : photo.canvas;
      const srcW = useVideo ? video.videoWidth : photo.width;
      const srcH = useVideo ? video.videoHeight : photo.height;

      const focused = mode === "focused";

      // Part of the source to use (default: the whole image)
      let sx = 0;
      let sy = 0;
      let sw = srcW;
      let sh = srcH;
      let areaW;
      let areaH;

      if (focused) {
        // FIT: the whole image is visible. Leave ±400px on the left and right
        // so it doesn't cover the title & control card.
        const boxW = Math.max(p.width * 0.5, p.width - 800);
        const boxH = p.height * 0.92;
        const scale = Math.min(boxW / srcW, boxH / srcH);
        areaW = srcW * scale;
        areaH = srcH * scale;
      } else {
        // COVER: the small panel (±1/3 of the screen, a bit wider for the hover effect)
        // is filled completely, cropping the middle of the photo.
        areaW = p.width * 0.4;
        areaH = p.height;
        const panelAspect = areaW / areaH;
        if (srcW / srcH > panelAspect) {
          sw = srcH * panelAspect;
          sx = (srcW - sw) / 2;
        } else {
          sh = srcW / panelAspect;
          sy = (srcH - sh) / 2;
        }
      }
      const x0 = (p.width - areaW) / 2;
      const y0 = (p.height - areaH) / 2;

      // Grid (same formula as the reference)
      const cols = focused ? settings.resolution : PREVIEW_COLUMNS;
      const rows = Math.max(1, Math.floor((cols * sh) / sw / 2));
      const w = areaW / cols;
      const h = areaH / rows;

      // Shrink the source to cols × rows (mirrored for the camera so it feels like a mirror)
      if (sampler.width !== cols || sampler.height !== rows) {
        sampler.width = cols;
        sampler.height = rows;
      }
      sctx.save();
      if (useVideo && settings.mirror) sctx.setTransform(-1, 0, 0, 1, cols, 0);
      sctx.drawImage(source, sx, sy, sw, sh, 0, 0, cols, rows);
      sctx.restore();
      const px = sctx.getImageData(0, 0, cols, rows).data;

      // Draw the block characters.
      // Uses the canvas's native fillText (drawingContext) — same result as p.text(),
      // but ±8x faster, which matters with thousands of characters per frame.
      const ctx = p.drawingContext;
      ctx.font = `${w * settings.spacing}px monospace`; // = textSize(w * spacing), set once
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = "#000";
      const last = BLOCKS.length - 1;
      const bright = focused ? settings.brightness : PREVIEW_BRIGHTNESS;

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const brightness = ((px[i] + px[i + 1] + px[i + 2]) / (3 * 255)) * bright;

          // constrain: in the reference, brightness > 1 gives an index outside the array (undefined)
          const idx = p.constrain(Math.floor(brightness * last), 0, last);
          if (idx === last) continue; // a space, nothing to draw

          ctx.fillText(BLOCKS[idx], x0 + x * w, y0 + y * h);
        }
      }

      drawMessage();

      // Info is refreshed every 15 frames while the camera runs, or on every redraw for the photo
      if (infoEl && (!useVideo || p.frameCount % 15 === 0)) {
        infoEl.innerHTML =
          `${useVideo ? "Camera" : "Photo"} · ${cols}×${rows} cells · ` +
          `${useVideo ? Math.round(p.frameRate()) + " fps" : "static"}<br>` +
          "<b>S</b> save · <b>M</b> mirror";
      }
    };

    function drawMessage() {
      if (!message || mode !== "focused") return;
      p.push();
      p.textFont("system-ui");
      p.textSize(15);
      p.textAlign(p.CENTER, p.CENTER);
      const tw = p.textWidth(message) + 32;
      p.fill(0, 170);
      p.rect(p.width / 2 - tw / 2, p.height - 70, tw, 36, 18);
      p.fill(255);
      p.text(message, p.width / 2, p.height - 52);
      p.pop();
    }

    // ---------- HTML control panel ----------
    function createControls() {
      const box = document.getElementById("controls-receipt");
      UI.slider(box, "Brightness", 0, 2, settings.brightness, 0.1, (v) => {
        settings.brightness = v;
        p.redraw();
      });
      UI.slider(box, "Resolution", 40, 250, settings.resolution, 10, (v) => {
        settings.resolution = v;
        p.redraw();
      });
      UI.slider(box, "Spacing", 0.8, 3, settings.spacing, 0.1, (v) => {
        settings.spacing = v;
        p.redraw();
      });

      sourceChoice = UI.choice(box, ["Camera", "Photo"], 0, (i) => {
        settings.useCamera = i === 0;
        if (settings.useCamera) {
          message = "";
          startCamera();
        } else {
          stopCamera();
          p.noLoop();
          p.redraw();
        }
      });
      mirrorChoice = UI.choice(box, ["Mirror", "Normal"], 0, (i) => {
        settings.mirror = i === 0;
        p.redraw();
      });

      UI.button(box, "Save PNG", save);
      infoEl = UI.info(box, "<b>S</b> save · <b>M</b> mirror");
    }

    function save() {
      p.saveCanvas("receipt-barcode", "png");
    }

    p.keyPressed = () => {
      if (window.DASHBOARD.focused !== ID) return;
      if (p.key === "s" || p.key === "S") save();
      if (p.key === "m" || p.key === "M") {
        settings.mirror = !settings.mirror;
        mirrorChoice.setActive(settings.mirror ? 0 : 1);
        p.redraw();
      }
    };

    // ---------- Called by the dashboard ----------
    window.SKETCHES[ID] = {
      setMode(m) {
        mode = m;
        if (m === "focused") {
          if (settings.useCamera) startCamera();
          p.redraw();
        } else {
          // The camera is only on while the panel is open
          stopCamera();
          p.noLoop();
          if (m === "overview") p.redraw();
        }
      },
    };
  };

  new p5(sketch, document.getElementById("stage-receipt"));
})();
