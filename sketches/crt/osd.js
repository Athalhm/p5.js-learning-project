/**
 * Old-school TV/VCR On-Screen Display for the Analog CRT sketch:
 * PLAY, channel, status message, timecode and a blinking REC.
 * Used by sketches/crt/crt.js through window.CRT.drawOSD.
 */
window.CRT = window.CRT || {};

(function () {
  /**
   * Draws the OSD into the 2D buffer `osd`.
   * info = { t (seconds), channel (text), message (text or "") }
   */
  function drawOSD(p, osd, info) {
    const { t, channel, message } = info;
    const w = osd.width;
    const h = osd.height;
    // Phones: smaller text. Portrait keeps it clear of the title on top and of the
    // buttons at the bottom; landscape keeps it left of the button column on the right.
    const mobile = window.DASHBOARD.isMobile();
    const stacked = window.DASHBOARD.isStacked();
    const size = mobile ? Math.max(13, Math.min(h * 0.035, w * 0.04)) : Math.max(16, h * 0.035);
    const margin = size * 1.6;
    const top = stacked ? 100 : margin;
    const bottom = stacked ? h - 90 : h - margin;

    osd.clear();
    osd.textFont("monospace");
    osd.textSize(size);
    osd.noStroke();
    osd.fill(150, 255, 175);

    // All OSD text sits on the right, because the left holds the title & control card
    const right = mobile && !stacked ? w - 100 : w - margin * 2.2;
    osd.textAlign(p.RIGHT, p.TOP);
    osd.text("▶ PLAY", right, top);
    osd.text(channel, right, top + size * 1.4);

    // Status message (camera starting / not available), top center
    if (message) {
      osd.textAlign(p.CENTER, p.TOP);
      osd.text(message, w / 2, mobile ? top + size * 3.2 : margin);
      osd.textAlign(p.RIGHT, p.TOP);
    }

    const seconds = Math.floor(t);
    const tc = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
    osd.textAlign(p.RIGHT, p.BOTTOM);
    osd.text("SP  " + tc, right, bottom);

    // Blinking REC
    if (Math.floor(t * 2) % 2 === 0) {
      osd.fill(255, 90, 90);
      osd.text("● REC", right, bottom - size * 1.4);
    }
  }

  window.CRT.drawOSD = drawOSD;
})();
