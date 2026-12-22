/**
 * The receipt-barcode drawing algorithm, shared by the live filter and the
 * printed receipt. Used through window.RECEIPT.
 *
 *   - Each cell's brightness is taken: (r+g+b) / (3*255) * brightness.
 *   - Brightness picks one of the Unicode block characters
 *     █ ▉ ▊ ▋ ▌ ▍ ▎ ▏ (space) — the brighter, the thinner the block.
 *   - Characters are drawn with textSize = cellWidth * spacing, so the blocks
 *     touch each other and form vertical lines like a barcode/receipt.
 */
window.RECEIPT = window.RECEIPT || {};

(function () {
  // Unicode block levels (darkest -> lightest), same as the reference
  const BLOCKS = ["\u2588", "\u2589", "\u258A", "\u258B", "\u258C", "\u258D", "\u258E", "\u258F", " "];

  /**
   * Draws block characters for one sampled frame into a 2D context.
   * px = RGBA pixels of a cols × rows image; (x0, y0) = top-left; w × h = cell size.
   * Uses the canvas's native fillText — same result as p.text(), but ±8x faster,
   * which matters with thousands of characters per frame.
   */
  function drawBlocks(ctx, px, cols, rows, x0, y0, w, h, bright, spacing) {
    ctx.font = `${w * spacing}px monospace`; // = textSize(w * spacing), set once
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const last = BLOCKS.length - 1;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        const brightness = ((px[i] + px[i + 1] + px[i + 2]) / (3 * 255)) * bright;

        // constrain: in the reference, brightness > 1 gives an index outside the array (undefined)
        const idx = Math.min(last, Math.max(0, Math.floor(brightness * last)));
        if (idx === last) continue; // a space, nothing to draw

        ctx.fillText(BLOCKS[idx], x0 + x * w, y0 + y * h);
      }
    }
  }

  window.RECEIPT.drawBlocks = drawBlocks;
})();
