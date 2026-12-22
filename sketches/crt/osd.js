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
    const size = Math.max(16, h * 0.035);
    const margin = size * 1.6;

    osd.clear();
    osd.textFont("monospace");
    osd.textSize(size);
    osd.noStroke();
    osd.fill(150, 255, 175);

    // All OSD text sits on the right, because the left holds the title & control card
    const right = w - margin * 2.2;
    osd.textAlign(p.RIGHT, p.TOP);
    osd.text("▶ PLAY", right, margin);
    osd.text(channel, right, margin + size * 1.4);

    // Status message (camera starting / not available), top center
    if (message) {
      osd.textAlign(p.CENTER, p.TOP);
      osd.text(message, w / 2, margin);
      osd.textAlign(p.RIGHT, p.TOP);
    }

    const seconds = Math.floor(t);
    const tc = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
    osd.textAlign(p.RIGHT, p.BOTTOM);
    osd.text("SP  " + tc, right, h - margin);

    // Blinking REC
    if (Math.floor(t * 2) % 2 === 0) {
      osd.fill(255, 90, 90);
      osd.text("● REC", right, h - margin - size * 1.4);
    }
  }

  window.CRT.drawOSD = drawOSD;
})();
