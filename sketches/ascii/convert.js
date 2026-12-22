/**
 * Image -> text conversion and row drawing for the ASCII Art sketch.
 * Used by sketches/ascii/ascii.js through window.ASCII.
 *
 *   1. The image is shrunk to a columns × rows grid (1 pixel = 1 character).
 *   2. Each pixel's brightness (luminance) is computed, then contrast & brightness are applied.
 *   3. Brightness is mapped to a character: dark = sparse (" ."), bright = dense ("#@").
 */
(function () {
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
  const PREVIEW_COLUMNS = 70; // number of columns in the overview (small panel)

  /**
   * Converts one image into lines of text.
   *   source   = { src, sx, sy, sw, sh, mirror }  (what to draw and its crop)
   *   opts     = { focused, settings, charAspect, sctx }  (sctx: 2D context of the sampler canvas)
   * Returns { lines, pixelColors, layout }.
   */
  function convert(p, source, opts) {
    const { src, sx, sy, sw, sh, mirror } = source;
    const { focused, settings, charAspect, sctx } = opts;
    const sampler = sctx.canvas;
    const w = p.width;
    const h = p.height;

    // Image box: in overview only ~1/3 of the screen is visible in the panel.
    // When focused, leave room for the title, the control card and the capture button.
    // Portrait phone: panels are stacked, so the visible part is a full-width band instead.
    // Landscape phone: title top left, buttons in a column on the right.
    const { isMobile, isStacked } = window.DASHBOARD;
    let boxW;
    let boxH;
    if (isStacked()) {
      boxW = focused ? w * 0.94 : w * 0.9;
      boxH = focused ? Math.max(h * 0.4, h - 220) : (h / 3) * 0.8;
    } else if (isMobile() && focused) {
      boxW = Math.max(w * 0.4, w - 2 * 200);
      boxH = h - 40;
    } else {
      boxW = focused ? Math.max(w * 0.5, w - 680) : (w / 3) * 0.88;
      boxH = focused ? Math.max(h * 0.5, h - 220) : h * 0.8;
    }

    // Fit the image into the box, keeping its aspect ratio
    const scale = Math.min(boxW / sw, boxH / sh);
    const imageW = sw * scale;
    const imageH = sh * scale;

    const columns = focused ? settings.columns : PREVIEW_COLUMNS;
    const cellWidth = imageW / columns;
    const fontSize = cellWidth / charAspect; // height of 1 character
    const rowCount = Math.max(1, Math.round(imageH / fontSize));

    const layout = {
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
    const lines = [];
    const pixelColors = [];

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

    return { lines, pixelColors, layout };
  }

  function setFont(ctx, layout) {
    ctx.font = `${layout.fontSize}px monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
  }

  // Uses the canvas's native fillText (same result as p.text(), but faster),
  // which keeps the live camera smooth. art = { lines, pixelColors, layout }
  function drawRow(ctx, art, y, settings) {
    const { lines, pixelColors, layout } = art;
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

  /** Copies only the ASCII image area (plus a small margin) of the canvas into a new canvas. */
  function cropToArt(p, layout) {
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
    return out;
  }

  window.ASCII = { CHARSET_NAMES, convert, setFont, drawRow, cropToArt };
})();
