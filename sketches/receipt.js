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
 *
 * Photo booth: "Take photo" freezes the current frame and prints a receipt that
 * slides down from a printer slot in steps. The frozen frame becomes the barcode
 * on the receipt, and the receipt is saved as a PNG when printing ends.
 * "Take another" tears the receipt off (it falls away) and returns to the live view.
 */
(function () {
  const ID = "receipt";

  // Unicode block levels (darkest -> lightest), same as the reference
  const BLOCKS = [
    "\u2588",
    "\u2589",
    "\u258A",
    "\u258B",
    "\u258C",
    "\u258D",
    "\u258E",
    "\u258F",
    " ",
  ];

  const BG = "#B9BFC8";
  const PREVIEW_COLUMNS = 90;
  // The preview photo is quite dark, so the dashboard uses a higher brightness.
  // When the panel is open, the Brightness slider is used (default 1.1 like the reference).
  const PREVIEW_BRIGHTNESS = 2.0;

  // Print animation: the paper moves in steps like a thermal printer
  const PRINT_STEPS = 5;
  const STEP_MS = 320; // one step = a quick move + a short pause
  const MOVE_FRACTION = 0.4; // part of each step spent moving
  const DROP_MS = 450; // "Take another": how long the old receipt takes to fall away

  // Receipt look
  const RECEIPT_W = 380; // logical width in px
  const PAPER_TOP = "#fbfbf9";
  const PAPER_BOTTOM = "#efefeb";
  const INK = "#2f2f2f";
  const SIDE = 28; // left/right text margin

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

    // Camera
    let video = null;
    let stream = null;
    let requesting = false;
    let message = "";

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
    let infoDirty = true; // refresh the info line on the next live frame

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
        else if (phase === "live") p.loop();
        else p.redraw();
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
      updateCaptureButton();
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
      if (phase === "live") drawLive();
      else drawReceiptScene();
      drawMessage();
    };

    /** Draws block characters for one sampled frame into a 2D context. */
    function drawBlocks(ctx, px, cols, rows, x0, y0, w, h, bright, spacing) {
      ctx.font = `${w * spacing}px monospace`; // = textSize(w * spacing), set once
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const last = BLOCKS.length - 1;

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const brightness =
            ((px[i] + px[i + 1] + px[i + 2]) / (3 * 255)) * bright;

          // constrain: in the reference, brightness > 1 gives an index outside the array (undefined)
          const idx = p.constrain(Math.floor(brightness * last), 0, last);
          if (idx === last) continue; // a space, nothing to draw

          ctx.fillText(BLOCKS[idx], x0 + x * w, y0 + y * h);
        }
      }
    }

    function drawLive() {
      p.background(BG);

      // Pick the source: webcam (once ready) or photo
      const useVideo = cameraReady();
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
      if (
        phase !== "live" ||
        mode !== "focused" ||
        !lastFrame ||
        !lastFrame.focused
      )
        return;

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
      receipt = buildReceipt(shot);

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
      if (next === "shown")
        infoEl.innerHTML =
          "Saved <b>receipt-barcode.png</b><br><b>S</b> save again";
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
      if (!captureBtn) return;
      const label = captureBtn.querySelector("span");
      if (phase !== "live") label.textContent = "Take another";
      else
        label.textContent = settings.useCamera ? "Take photo" : "Print receipt";
      captureBtn.disabled = phase === "printing" || phase === "dropping";
    }

    /** On-screen scale so the whole receipt fits with the barcode in the center. */
    function receiptScale() {
      const above = receipt.barcodeCenterY;
      const below = receipt.height - receipt.barcodeCenterY;
      // keep room at the bottom for the "Take photo" button
      return Math.min(
        1.3,
        (p.height / 2 - 30) / above,
        (p.height / 2 - 100) / below,
      );
    }

    function drawReceiptScene() {
      const t = p.millis() - phaseStart;

      // Frozen live view, dimmed
      p.image(frozen, 0, 0, p.width, p.height);
      p.fill(0, 90);
      p.rect(0, 0, p.width, p.height);

      const s = receiptScale();
      const rw = receipt.width * s;
      const rh = receipt.height * s;
      const x = (p.width - rw) / 2;
      const endY = p.height / 2 - receipt.barcodeCenterY * s; // barcode exactly in the center
      const startY = -rh - 10; // fully hidden above the screen

      let y = endY;
      let angle = 0;
      let alpha = 255;
      let finished = false;

      if (phase === "printing") {
        if (t >= PRINT_STEPS * STEP_MS) {
          finished = true;
        } else {
          // Step-wise feed: move quickly (ease-out), then pause until the next step
          const step = Math.floor(t / STEP_MS);
          const local = (t % STEP_MS) / STEP_MS;
          const move = Math.min(1, local / MOVE_FRACTION);
          const eased = 1 - Math.pow(1 - move, 3);
          y = p.lerp(startY, endY, (step + eased) / PRINT_STEPS);
          if (move < 1) y += p.random(-0.8, 0.8); // printer vibration while feeding
        }
      } else if (phase === "dropping") {
        // Torn off: falls with gravity, tilts a little and fades
        const k = Math.min(1, t / DROP_MS);
        y = endY + (p.height - endY + 20) * k * k;
        angle = 0.12 * k * k;
        alpha = 255 * (1 - 0.5 * k);
        if (k >= 1) finished = true;
      }

      // Receipt with a soft shadow
      const ctx = p.drawingContext;
      p.push();
      p.translate(x + rw / 2, y + rh / 2);
      p.rotate(angle);
      ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      p.tint(255, alpha);
      p.image(receipt, -rw / 2, -rh / 2, rw, rh);
      p.pop();
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      drawPrinterSlot(rw);

      if (!finished) return;

      if (phase === "printing") {
        setPhase("shown");
        p.noLoop();
        p.redraw(); // draw the resting position once
        saveReceipt();
      } else if (phase === "dropping") {
        resetToLive();
        if (cameraReady()) p.loop();
        else p.noLoop();
        p.redraw();
      }
    }

    // Dark printer mouth at the top of the screen; the paper comes out from under it
    function drawPrinterSlot(rw) {
      const slotW = rw + 60;
      const x = (p.width - slotW) / 2;
      p.push();
      p.noStroke();
      p.fill(24, 26, 30);
      p.rect(x, -14, slotW, 34, 10);
      p.fill(60, 64, 72);
      p.rect(x + 22, 14, slotW - 44, 3, 2);
      p.pop();
    }

    // ---------- Receipt rendering ----------
    function pad2(n) {
      return String(n).padStart(2, "0");
    }

    // ---------- Thermal paper texture ----------
    let grainTile = null; // small noise tile, built once and repeated as a pattern

    function getGrainTile() {
      if (grainTile) return grainTile;
      const size = 128;
      grainTile = document.createElement("canvas");
      grainTile.width = size;
      grainTile.height = size;
      const tctx = grainTile.getContext("2d");
      const img = tctx.createImageData(size, size);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        // grey speck, either a bit darker or a bit lighter than the paper
        const v = Math.random() < 0.5 ? 90 : 255;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = Math.random() * (v === 255 ? 18 : 14);
      }
      tctx.putImageData(img, 0, 0);
      return grainTile;
    }

    /** Fine grain, fibers and soft uneven tone, like a cashier's thermal slip. */
    function paintPaperTexture(ctx, W, H) {
      ctx.save();

      // 1. Fine grain: a repeated noise tile, drawn twice at different offsets
      //    so the repeat isn't visible. Scaled to half size = 1 device pixel per speck.
      const pattern = ctx.createPattern(getGrainTile(), "repeat");
      for (const pass of [1, 0.5]) {
        pattern.setTransform(
          new DOMMatrix()
            .translate(Math.random() * 128, Math.random() * 128)
            .scale(0.5),
        );
        ctx.globalAlpha = pass;
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalAlpha = 1;

      // 2. Faint uneven tone: a few large soft blotches
      for (let i = 0; i < 4; i++) {
        const x = Math.random() * W;
        const y = Math.random() * H;
        const r = 80 + Math.random() * 140;
        const blot = ctx.createRadialGradient(x, y, 0, x, y, r);
        blot.addColorStop(0, "rgba(200, 195, 180, 0.07)");
        blot.addColorStop(1, "rgba(200, 195, 180, 0)");
        ctx.fillStyle = blot;
        ctx.fillRect(0, 0, W, H);
      }

      // 3. Paper fibers: short thin curved strokes, mostly darker, some lighter
      ctx.lineCap = "round";
      for (let i = 0; i < 150; i++) {
        const light = Math.random() < 0.2;
        const x = Math.random() * W;
        const y = Math.random() * H;
        const len = 4 + Math.random() * 12;
        const a = Math.random() * Math.PI * 2;
        const bend = (Math.random() - 0.5) * len * 0.6;
        const ex = x + Math.cos(a) * len;
        const ey = y + Math.sin(a) * len;
        ctx.strokeStyle = light
          ? "rgba(255, 255, 255, 0.3)"
          : `rgba(120, 115, 105, ${0.06 + Math.random() * 0.07})`;
        ctx.lineWidth = 0.4 + Math.random() * 0.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(
          (x + ex) / 2 - Math.sin(a) * bend,
          (y + ey) / 2 + Math.cos(a) * bend,
          ex,
          ey,
        );
        ctx.stroke();
      }

      // 4. Slightly duller left and right edges
      const edge = ctx.createLinearGradient(0, 0, W, 0);
      edge.addColorStop(0, "rgba(0, 0, 0, 0.05)");
      edge.addColorStop(0.12, "rgba(0, 0, 0, 0)");
      edge.addColorStop(0.88, "rgba(0, 0, 0, 0)");
      edge.addColorStop(1, "rgba(0, 0, 0, 0.05)");
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, W, H);

      ctx.restore();
    }

    /**
     * Draws the receipt top to bottom. With g = null it only measures and returns the
     * layout, so the graphics can be created with the exact height first.
     */
    function paintReceipt(g, shot, height) {
      const W = RECEIPT_W;
      const barcodeW = W - 60;
      const barcodeH = barcodeW * ((shot.rows * 2) / shot.cols);
      const d = shot.time;
      const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

      let y = 36;

      if (g) {
        // Paper with a subtle vertical gradient
        const ctx = g.drawingContext;
        const grad = ctx.createLinearGradient(0, 0, 0, height);
        grad.addColorStop(0, PAPER_TOP);
        grad.addColorStop(1, PAPER_BOTTOM);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, height);

        paintPaperTexture(ctx, W, height);

        // Scalloped (torn) top and bottom edges (also cuts the texture)
        g.erase();
        for (let x = 7; x < W; x += 14) {
          g.circle(x, 0, 9);
          g.circle(x, height, 9);
        }
        g.noErase();

        g.noStroke();
        g.fill(INK);
        g.textFont("monospace");
      }

      const center = (txt, size, style, gap) => {
        if (g) {
          g.textStyle(style || p.NORMAL);
          g.textSize(size);
          g.textAlign(p.CENTER, p.TOP);
          g.text(txt, W / 2, y);
        }
        y += gap;
      };
      const row = (left, right) => {
        if (g) {
          g.textStyle(p.NORMAL);
          g.textSize(13);
          g.textAlign(p.LEFT, p.TOP);
          g.text(left, SIDE, y);
          g.textAlign(p.RIGHT, p.TOP);
          g.text(right, W - SIDE, y);
        }
        y += 21;
      };
      const separator = () => center("* ".repeat(17).trim(), 13, p.NORMAL, 26);

      center("P5.JS RECEIPT", 19, p.BOLD, 28);
      center("Receipt Barcode Filter", 12, p.NORMAL, 18);
      center(`${date}  ${time}`, 12, p.NORMAL, 26);
      separator();
      center("PHOTO RECEIPT", 17, p.NORMAL, 28);
      separator();
      row("Source", shot.source);
      row("Resolution", `${shot.cols}×${shot.rows}`);
      row("Brightness", shot.brightness.toFixed(1));
      row("Spacing", shot.spacing.toFixed(1));
      row("Mirror", shot.mirror ? "On" : "Off");
      y += 4;
      separator();
      if (g) {
        g.textStyle(p.BOLD);
        g.textSize(20);
        g.textAlign(p.LEFT, p.TOP);
        g.text("Total", SIDE, y);
        g.textAlign(p.RIGHT, p.TOP);
        g.text("1 photo", W - SIDE, y);
      }
      y += 32;
      separator();
      center("THANK YOU FOR VISITING!", 16, p.BOLD, 34);

      // Barcode = the captured frame, drawn with the same block algorithm
      const barcodeX = (W - barcodeW) / 2;
      const barcodeY = y;
      if (g) {
        const ctx = g.drawingContext;
        ctx.save();
        ctx.beginPath();
        ctx.rect(barcodeX, barcodeY, barcodeW, barcodeH);
        ctx.clip(); // the blocks overlap their cells, keep them inside the barcode area
        ctx.fillStyle = "#151515"; // thermal print is never perfectly black
        const cw = barcodeW / shot.cols;
        const chh = barcodeH / shot.rows;
        drawBlocks(
          ctx,
          shot.px,
          shot.cols,
          shot.rows,
          barcodeX,
          barcodeY,
          cw,
          chh,
          shot.brightness,
          shot.spacing,
        );
        ctx.restore();
      }
      y += barcodeH + 10;

      // Barcode number from the capture time
      const digits = `${date.replace(/-/g, "")}${time.replace(/:/g, "")}`
        .split("")
        .join(" ");
      center(digits, 11, p.NORMAL, 18);
      y += 22;

      return { height: Math.ceil(y), barcodeCenterY: barcodeY + barcodeH / 2 };
    }

    function buildReceipt(shot) {
      const layout = paintReceipt(null, shot, 0);
      const g = p.createGraphics(RECEIPT_W, layout.height);
      g.pixelDensity(2);
      paintReceipt(g, shot, layout.height);
      g.barcodeCenterY = layout.barcodeCenterY;
      return g;
    }

    /** Saves the receipt on a light grey background with a soft shadow. */
    function saveReceipt() {
      if (!receipt) return;
      const margin = 50;
      const out = p.createGraphics(
        receipt.width + margin * 2,
        receipt.height + margin * 2,
      );
      out.pixelDensity(2);
      out.background("#e9e9e9");
      const ctx = out.drawingContext;
      ctx.shadowColor = "rgba(0, 0, 0, 0.25)";
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 8;
      out.image(receipt, margin, margin);
      p.saveCanvas(out, "receipt-barcode", "png");
      // the download reads the canvas asynchronously, so remove it a bit later
      setTimeout(() => out.remove(), 2000);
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
        updateCaptureButton();
      });
      mirrorChoice = UI.choice(box, ["Mirror", "Normal"], 0, (i) => {
        settings.mirror = i === 0;
        p.redraw();
      });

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
        // Don't cut off a print or a drop that is still animating
        if (phase === "printing" || phase === "dropping") return;
        const url = URL.createObjectURL(file);
        p.loadImage(url, (img) => {
          URL.revokeObjectURL(url);
          userPhoto = img;
          // A new photo means photo mode
          settings.useCamera = false;
          sourceChoice.setActive(1);
          stopCamera();
          message = "";
          if (phase !== "live") resetToLive();
          updateCaptureButton();
          p.noLoop();
          p.redraw();
        });
      });
      UI.button(box, "Change photo", () => input.click());

      infoEl = UI.info(box, "<b>S</b> take photo · <b>M</b> mirror");

      // Big bottom-center button: "Take photo" / "Take another"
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
        else if (phase === "shown") saveReceipt();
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
          if (settings.useCamera) startCamera();
          p.redraw();
        } else {
          // The camera is only on while the panel is open
          stopCamera();
          resetToLive();
          p.noLoop();
          if (m === "overview") p.redraw();
        }
      },
    };
  };

  new p5(sketch, document.getElementById("stage-receipt"));
})();
