/**
 * The printed receipt: thermal paper, text, the photo as a barcode, and the PNG export.
 * Everything is drawn in code (no receipt image). Used through window.RECEIPT.paper.
 *
 *   build(p, shot)      -> p5.Graphics with the receipt (+ .barcodeCenterY)
 *   save(p, receipt)    -> downloads receipt-barcode.png (receipt on light grey)
 *
 * shot = { px, cols, rows, source, mirror, brightness, spacing, time }
 */
window.RECEIPT = window.RECEIPT || {};

(function () {
  // Receipt look
  const RECEIPT_W = 380; // logical width in px
  const PAPER_TOP = "#fbfbf9";
  const PAPER_BOTTOM = "#efefeb";
  const INK = "#2f2f2f";
  const SIDE = 28; // left/right text margin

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
      pattern.setTransform(new DOMMatrix().translate(Math.random() * 128, Math.random() * 128).scale(0.5));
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
      ctx.strokeStyle = light ? "rgba(255, 255, 255, 0.3)" : `rgba(120, 115, 105, ${0.06 + Math.random() * 0.07})`;
      ctx.lineWidth = 0.4 + Math.random() * 0.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo((x + ex) / 2 - Math.sin(a) * bend, (y + ey) / 2 + Math.cos(a) * bend, ex, ey);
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

  // ---------- Receipt rendering ----------
  /**
   * Draws the receipt top to bottom. With g = null it only measures and returns the
   * layout, so the graphics can be created with the exact height first.
   */
  function paintReceipt(p, g, shot, height) {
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
      window.RECEIPT.drawBlocks(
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
    const digits = `${date.replace(/-/g, "")}${time.replace(/:/g, "")}`.split("").join(" ");
    center(digits, 11, p.NORMAL, 18);
    y += 22;

    return { height: Math.ceil(y), barcodeCenterY: barcodeY + barcodeH / 2 };
  }

  function build(p, shot) {
    const layout = paintReceipt(p, null, shot, 0);
    const g = p.createGraphics(RECEIPT_W, layout.height);
    g.pixelDensity(2);
    paintReceipt(p, g, shot, layout.height);
    g.barcodeCenterY = layout.barcodeCenterY;
    return g;
  }

  /** Saves the receipt on a light grey background with a soft shadow. */
  function save(p, receipt) {
    if (!receipt) return;
    const margin = 50;
    const out = p.createGraphics(receipt.width + margin * 2, receipt.height + margin * 2);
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

  window.RECEIPT.paper = { build, save };
})();
