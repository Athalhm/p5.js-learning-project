/**
 * RECEIPT BARCODE FILTER
 * Port of the "receipt-image-processing" sketch (vjthlk, inspired by @samdape)
 * into a realtime camera filter.
 *
 * Same core idea as the reference code (the drawing itself is in sketches/receipt/blocks.js):
 *   - The image is split into a cols × rows grid. rows = cols * height / width / 2
 *     (each cell is twice as tall as it is wide).
 *   - Each cell's brightness picks a Unicode block character █ ▉ ▊ ▋ ▌ ▍ ▎ ▏ (space).
 *   - The characters overlap, so they form vertical lines like a barcode/receipt.
 *
 * Difference: the image source is the webcam, every frame (while the panel is open).
 * In the overview (small panel) a photo is used as a preview.
 *
 * Photo booth: "Take photo" freezes the current frame and prints a receipt that
 * slides down from a printer slot in steps. The frozen frame becomes the barcode
 * on the receipt, and the receipt is saved as a PNG when printing ends.
 * "Take another" tears the receipt off (it falls away) and returns to the live view.
 *
 * Files:
 *   sketches/receipt/blocks.js   block-character barcode drawing
 *   sketches/receipt/paper.js    the printed receipt (paper texture, text, export)
 *   sketches/receipt/printer.js  print / drop animation
 *   sketches/receipt/receipt.js  this file: live filter, print/drop animation, controls
 *   js/camera.js, js/photo-input.js  shared camera + "Change photo" helpers
 */
(function () {
  const ID = "receipt";
  const { drawBlocks, paper, printer } = window.RECEIPT;

  const BG = "#B9BFC8";
  const PREVIEW_COLUMNS = 90;
  // The preview photo is quite dark, so the dashboard uses a higher brightness.
  // When the panel is open, the Brightness slider is used (default 1.1 like the reference).
  const PREVIEW_BRIGHTNESS = 2.0;


  const sketch = (p) => {
    let photo; // default photo: dashboard preview + Photo source
    let userPhoto = null; // photo loaded with "Change photo"
    let mode = "overview";

    const settings = {
      brightness: 1.1,
      resolution: 120,
      spacing: 2.1,
      useCamera: true,
      mirror: true,
    };

    let message = "";

    // Shared camera helper (js/camera.js); created right away because the
    // dashboard may call setMode() before setup() has run
    const cam = Camera.create({
      isWanted: () => mode === "focused" && settings.useCamera,
      onStatus: () => {
        message = "Starting camera…";
        p.redraw();
      },
      onReady: (wanted) => {
        message = "";
        if (!wanted) return;
        if (phase === "live") p.loop();
        else p.redraw();
      },
      onFail: (reason) =>
        cameraFailed(
          reason === "unsupported" ? "Browser does not support camera" : "Camera not available — showing photo",
        ),
    });

    // Small canvas for sampling: the source is shrunk to cols × rows,
    // so 1 pixel = 1 cell. Much faster than reading pixels one by one.
    const sampler = document.createElement("canvas");
    const sctx = sampler.getContext("2d", { willReadFrequently: true });

    // Photo booth state: "live" | "printing" | "shown" | "dropping"
    let phase = "live";
    let phaseStart = 0;
    let lastFrame = null; // last sampled frame of the live view
    let frozen = null; // screenshot of the live view at capture time (background)
    let receipt = null; // p5.Graphics with the printed receipt

    let sourceChoice;
    let mirrorChoice;
    let infoEl;
    let captureBtn;
    let flip; // round front/back camera button (mobile)
    let infoDirty = true; // refresh the info line on the next live frame

    p.preload = () => {
      photo = p.loadImage("assets/receipt.jpg");
    };

    p.setup = () => {
      p.createCanvas(p.windowWidth, p.windowHeight);
      p.textFont("monospace");
      p.textAlign(p.LEFT, p.TOP);
      p.noStroke();

      createControls();
      p.noLoop(); // a still photo only needs to be drawn once
    };

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      p.redraw();
    };

    function cameraFailed(text) {
      message = text;
      settings.useCamera = false;
      if (sourceChoice) sourceChoice.setActive(1);
      updateCaptureButton();
      p.noLoop();
      p.redraw();
    }

    // ---------- Drawing ----------
    p.draw = () => {
      if (phase === "live") drawLive();
      else drawReceiptScene();
      drawMessage();
    };

    function drawLive() {
      p.background(BG);

      // Pick the source: webcam (once ready) or photo
      const useVideo = cam.ready();
      const video = cam.video;
      const focused = mode === "focused";
      // An uploaded photo is used when the panel is open; the dashboard preview
      // keeps the default photo (PREVIEW_BRIGHTNESS is tuned for it)
      const still = focused && userPhoto ? userPhoto : photo;
      const source = useVideo ? video : still.canvas;
      const srcW = useVideo ? video.videoWidth : still.width;
      const srcH = useVideo ? video.videoHeight : still.height;

      // Part of the source to use (default: the whole image)
      let sx = 0;
      let sy = 0;
      let sw = srcW;
      let sh = srcH;
      let areaW;
      let areaH;

      const { isMobile, isStacked } = window.DASHBOARD;
      const stacked = isStacked();
      const landscape = isMobile() && !stacked;
      if (focused) {
        // FIT: the whole image is visible. Leave ±400px on the left and right
        // so it doesn't cover the title & control card.
        // Portrait phone: full width, with room for the title on top and the buttons below.
        // Landscape phone: room for the title (left) and the button column (right).
        let boxW = Math.max(p.width * 0.5, p.width - 800);
        let boxH = p.height * 0.92;
        if (stacked) {
          boxW = p.width * 0.94;
          boxH = Math.max(p.height * 0.4, p.height - 240);
        } else if (landscape) {
          boxW = Math.max(p.width * 0.4, p.width - 2 * 200);
        }
        const scale = Math.min(boxW / srcW, boxH / srcH);
        areaW = srcW * scale;
        areaH = srcH * scale;
      } else {
        // COVER: the small panel (±1/3 of the screen, a bit wider for the hover effect)
        // is filled completely, cropping the middle of the photo.
        // Mobile: the panels are stacked, so it is a full-width band instead.
        areaW = stacked ? p.width : p.width * 0.4;
        areaH = stacked ? p.height * 0.4 : p.height;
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

      // Draw the block characters
      const ctx = p.drawingContext;
      ctx.fillStyle = "#000";
      const bright = focused ? settings.brightness : PREVIEW_BRIGHTNESS;
      drawBlocks(ctx, px, cols, rows, x0, y0, w, h, bright, settings.spacing);

      // Remember this frame so "Take photo" can turn it into the barcode
      lastFrame = { px, cols, rows, useVideo, focused };

      // Info is refreshed every 15 frames while the camera runs, or on every redraw for the photo
      if (infoEl && (infoDirty || !useVideo || p.frameCount % 15 === 0)) {
        infoDirty = false;
        infoEl.innerHTML =
          `${useVideo ? "Camera" : "Photo"} · ${cols}×${rows} cells · ` +
          `${useVideo ? Math.round(p.frameRate()) + " fps" : "static"}<br>` +
          "<b>S</b> take photo · <b>M</b> mirror";
      }
    }

    function drawMessage() {
      if (!message || mode !== "focused") return;
      p.push();
      p.textFont("system-ui");
      p.textSize(15);
      p.textAlign(p.CENTER, p.CENTER);
      const tw = p.textWidth(message) + 32;
      p.fill(0, 170);
      p.rect(p.width / 2 - tw / 2, 24, tw, 36, 18);
      p.fill(255);
      p.text(message, p.width / 2, 42);
      p.pop();
    }

    // ---------- Photo booth ----------
    function capture() {
      if (phase !== "live" || mode !== "focused" || !lastFrame || !lastFrame.focused) return;

      const shot = {
        px: lastFrame.px.slice(),
        cols: lastFrame.cols,
        rows: lastFrame.rows,
        source: lastFrame.useVideo ? "Camera" : "Photo",
        mirror: lastFrame.useVideo && settings.mirror,
        brightness: settings.brightness,
        spacing: settings.spacing,
        time: new Date(),
      };

      frozen = p.get();
      if (receipt) receipt.remove();
      receipt = paper.build(p, shot);

      setPhase("printing");
      p.loop();
    }

    function takeAnother() {
      if (phase !== "shown") return;
      setPhase("dropping");
      p.loop();
    }

    function setPhase(next) {
      phase = next;
      phaseStart = p.millis();
      updateCaptureButton();
      if (!infoEl) return;
      if (next === "printing") infoEl.innerHTML = "Printing receipt…";
      if (next === "shown") infoEl.innerHTML = "Saved <b>receipt-barcode.png</b><br><b>S</b> save again";
    }

    // Back to the live view (used after the drop and when leaving the panel)
    function resetToLive() {
      phase = "live";
      if (receipt) receipt.remove();
      receipt = null;
      frozen = null;
      infoDirty = true;
      updateCaptureButton();
    }

    function updateCaptureButton() {
      if (flip) flip.setVisible(settings.useCamera && phase === "live");
      // mobile: the title fades out while a receipt hangs from the printer
      document.querySelector('.panel[data-id="receipt"]').classList.toggle("receipt-out", phase !== "live");
      if (!captureBtn) return;
      const label = captureBtn.querySelector("span");
      if (phase !== "live") label.textContent = "Take another";
      else label.textContent = settings.useCamera ? "Take photo" : "Print receipt";
      captureBtn.disabled = phase === "printing" || phase === "dropping";
    }

    // Printer animation (sketches/receipt/printer.js)
    function drawReceiptScene() {
      const t = p.millis() - phaseStart;
      const finished = printer.drawScene(p, { frozen, receipt, phase, t });
      if (!finished) return;

      if (phase === "printing") {
        setPhase("shown");
        p.noLoop();
        p.redraw(); // draw the resting position once
        paper.save(p, receipt);
      } else if (phase === "dropping") {
        resetToLive();
        if (cam.ready()) p.loop();
        else p.noLoop();
        p.redraw();
      }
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
          cam.start();
        } else {
          cam.stop();
          p.noLoop();
          p.redraw();
        }
        updateCaptureButton();
      });
      mirrorChoice = UI.choice(box, ["Mirror", "Normal"], 0, (i) => {
        settings.mirror = i === 0;
        p.redraw();
      });
      // Front camera = mirrored (selfie), back camera = normal; still adjustable above
      Camera.onFacingChange((f) => {
        settings.mirror = f === "user";
        mirrorChoice.setActive(settings.mirror ? 0 : 1);
        p.redraw();
      });

      UI.photoButton(
        box,
        p,
        (img) => {
          userPhoto = img;
          // A new photo means photo mode
          settings.useCamera = false;
          sourceChoice.setActive(1);
          cam.stop();
          message = "";
          if (phase !== "live") resetToLive();
          updateCaptureButton();
          p.noLoop();
          p.redraw();
        },
        // Don't cut off a print or a drop that is still animating
        () => phase !== "printing" && phase !== "dropping",
      );

      infoEl = UI.info(box, "<b>S</b> take photo · <b>M</b> mirror");

      // Big bottom-center button: "Take photo" / "Take another"
      flip = UI.cameraFlipButton(ID);
      captureBtn = document.getElementById("capture-receipt");
      captureBtn.addEventListener("click", () => {
        if (phase === "live") capture();
        else takeAnother();
      });
      updateCaptureButton();
    }

    p.keyPressed = () => {
      if (window.DASHBOARD.focused !== ID) return;
      if (p.key === "s" || p.key === "S") {
        if (phase === "live") capture();
        else if (phase === "shown") paper.save(p, receipt);
      }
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
          if (settings.useCamera) cam.start();
          p.redraw();
        } else {
          // The camera is only on while the panel is open
          cam.stop();
          resetToLive();
          p.noLoop();
          if (m === "overview") p.redraw();
        }
      },
    };
  };

  new p5(sketch, document.getElementById("stage-receipt"));
})();
