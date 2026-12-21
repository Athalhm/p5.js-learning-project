/**
 * ASCII ART
 * A photo turned into a grid of text characters.
 *
 * How it works:
 *   1. The photo is shrunk to a columns × rows grid (1 pixel = 1 character).
 *      resize() automatically averages the pixel colors in each area.
 *   2. Each pixel's brightness (luminance) is computed, then contrast & brightness are applied.
 *   3. Brightness is mapped to a character: dark = sparse (" ."), bright = dense ("#@").
 *   4. Characters are drawn in a monospace font, row by row ("typing" effect).
 *
 * Controls (when the panel is open): columns, contrast, brightness, character set,
 * mono/color, invert, change photo, save PNG/TXT. Key S = save PNG.
 */
(function () {
  const ID = "ascii";

  // Ordered DARK to BRIGHT (dark background, so a space = a dark part of the photo)
  const CHARSET = [
    " .:-=+*#%@",
    // Paul Bourke's charset (reversed so it runs dark -> bright)
    "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'. ".split("").reverse().join(""),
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

      createControls();
      convert();
      startReveal();
    };

    p.windowResized = () => {
      p.resizeCanvas(p.windowWidth, p.windowHeight);
      convert();
      startReveal();
    };

    // ---------- Photo -> text conversion ----------
    function convert() {
      const w = p.width;
      const h = p.height;

      // Image box: in overview only ~1/3 of the screen is visible in the panel
      const focused = mode === "focused";
      const boxW = focused ? w * 0.9 : (w / 3) * 0.88;
      const boxH = focused ? h * 0.9 : h * 0.8;

      // Fit the photo into the box, keeping its aspect ratio
      const scale = Math.min(boxW / photo.width, boxH / photo.height);
      const imageW = photo.width * scale;
      const imageH = photo.height * scale;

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

      // Shrink the photo: 1 resulting pixel = 1 character
      const small = photo.get();
      small.resize(columns, rowCount);
      small.loadPixels();

      const chars = CHARSET[settings.charset];
      lines = [];
      pixelColors = [];

      for (let y = 0; y < rowCount; y++) {
        let text = "";
        const rowColors = [];
        for (let x = 0; x < columns; x++) {
          const i = (y * columns + x) * 4;
          const r = small.pixels[i];
          const g = small.pixels[i + 1];
          const b = small.pixels[i + 2];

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
      p.loop();
    }

    p.draw = () => {
      if (!layout) return;

      // Add new rows based on elapsed time (earlier rows are not cleared)
      const progress = Math.min(1, (p.millis() - revealStartedAt) / REVEAL_DURATION);
      const target = Math.ceil(layout.rowCount * progress);
      p.textSize(layout.fontSize);

      for (let y = rowsDrawn; y < target; y++) drawRow(y);
      rowsDrawn = target;

      if (rowsDrawn >= layout.rowCount) p.noLoop();
    };

    function drawRow(y) {
      const posY = layout.y + y * layout.fontSize;
      // Block characters may use a fallback font with a different width,
      // so they are drawn one by one to stay aligned to the grid
      if (settings.color || settings.charset === 2) {
        // Color mode: each character gets the color of its original pixel
        if (!settings.color) p.fill(235);
        for (let x = 0; x < layout.columns; x++) {
          const c = lines[y][x];
          if (c === " ") continue;
          if (settings.color) {
            const [r, g, b] = pixelColors[y][x];
            p.fill(r, g, b);
          }
          p.text(c, layout.x + x * layout.cellWidth, posY);
        }
      } else {
        // Mono mode: a whole row at once (faster)
        p.fill(235);
        p.text(lines[y], layout.x, posY);
      }
    }

    // Re-convert + reveal animation (used when changing charset/mode/photo)
    function rebuild() {
      convert();
      startReveal();
    }

    // While dragging a slider there is no animation: draw every row at once
    function rebuildInstant() {
      convert();
      p.background(BG);
      p.textSize(layout.fontSize);
      for (let y = 0; y < layout.rowCount; y++) drawRow(y);
      rowsDrawn = layout.rowCount;
      p.noLoop();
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
          rebuild();
        });
        input.value = "";
      });

      UI.button(box, "Change photo", () => input.click());
      UI.button(box, "Save PNG", savePNG);
      UI.button(box, "Save TXT", () => p.saveStrings(lines, "ascii-art", "txt"));
      UI.info(box, "<b>S</b> save PNG");
    }

    function savePNG() {
      p.saveCanvas("ascii-art", "png");
    }

    p.keyPressed = () => {
      if (window.DASHBOARD.focused !== ID) return;
      if (p.key === "s" || p.key === "S") savePNG();
    };

    // ---------- Called by the dashboard ----------
    window.SKETCHES[ID] = {
      setMode(m) {
        const previous = mode;
        mode = m;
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
