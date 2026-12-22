/**
 * The printer animation for the Receipt Barcode sketch: the receipt feeds out of a
 * printer slot in steps, stops with the barcode in the screen center, and after
 * "Take another" it falls away. Used through window.RECEIPT.printer.
 *
 *   drawScene(p, { frozen, receipt, phase, t }) -> true when the current phase has finished
 */
window.RECEIPT = window.RECEIPT || {};

(function () {
  // Print animation: the paper moves in steps like a thermal printer
  const PRINT_STEPS = 5;
  const STEP_MS = 320; // one step = a quick move + a short pause
  const MOVE_FRACTION = 0.4; // part of each step spent moving
  const DROP_MS = 450; // "Take another": how long the old receipt takes to fall away

  // Mobile: fewer, bigger jumps, and the paper stays hanging from the printer slot
  // (on a narrow screen a centred barcode would leave the receipt floating)
  const MOBILE_PRINT_STEPS = 4;
  const MOBILE_TOP = 6; // receipt top, just under the slot
  // space for the buttons: below in portrait, in a side column in landscape
  const bottomRoom = () => (window.DASHBOARD.isStacked() ? 100 : 16);

  /** On-screen scale so the whole receipt fits with the barcode in the center. */
  function receiptScale(p, receipt) {
    const above = receipt.barcodeCenterY;
    const below = receipt.height - receipt.barcodeCenterY;
    // Mobile: the whole receipt fits between the slot and the buttons, and the screen width
    if (window.DASHBOARD.isMobile()) {
      return Math.min(
        1.3,
        (p.width - 32) / receipt.width,
        (p.height - MOBILE_TOP - bottomRoom()) / receipt.height,
      );
    }
    // keep room at the bottom for the "Take photo" button
    return Math.min(1.3, (p.height / 2 - 30) / above, (p.height / 2 - 100) / below);
  }

  /**
   * Draws the frozen live view, the receipt and the printer slot.
   * phase is "printing", "shown" or "dropping"; t = ms since that phase started.
   */
  function drawScene(p, { frozen, receipt, phase, t }) {
    // Frozen live view, dimmed
    p.image(frozen, 0, 0, p.width, p.height);
    p.fill(0, 90);
    p.rect(0, 0, p.width, p.height);

    const s = receiptScale(p, receipt);
    const rw = receipt.width * s;
    const rh = receipt.height * s;
    const x = (p.width - rw) / 2;
    const mobile = window.DASHBOARD.isMobile();
    const steps = mobile ? MOBILE_PRINT_STEPS : PRINT_STEPS;
    // desktop: barcode exactly in the center; mobile: top of the paper still in the slot
    const endY = mobile ? MOBILE_TOP : p.height / 2 - receipt.barcodeCenterY * s;
    const startY = -rh - 10; // fully hidden above the screen

    let y = endY;
    let angle = 0;
    let alpha = 255;
    let finished = false;

    if (phase === "printing") {
      if (t >= steps * STEP_MS) {
        finished = true;
      } else {
        // Step-wise feed: move quickly (ease-out), then pause until the next step
        const step = Math.floor(t / STEP_MS);
        const local = (t % STEP_MS) / STEP_MS;
        const move = Math.min(1, local / MOVE_FRACTION);
        const eased = 1 - Math.pow(1 - move, 3);
        y = p.lerp(startY, endY, (step + eased) / steps);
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

    drawPrinterSlot(p, rw);
    return finished;
  }

  // Dark printer mouth at the top of the screen; the paper comes out from under it
  function drawPrinterSlot(p, rw) {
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

  window.RECEIPT.printer = { drawScene };
})();
