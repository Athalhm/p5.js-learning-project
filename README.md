# p5.js Creative Coding

Three creative coding pieces built with [p5.js](https://p5js.org/) and shown in one dashboard with three panels:

| Piece               | What it does                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| **Analog CRT**      | A spinning 3D object, the webcam or a photo, shown through a tube TV (CRT) shader |
| **ASCII Art**       | Turns any image into text characters                                              |
| **Receipt Barcode** | Draws any image as thermal receipt-style barcode lines                            |

**Live demo:** https://p5js-learning-project.vercel.app/

Plain HTML, CSS and JavaScript. No build step and no dependencies beyond p5.js, which is included in `libraries/`.

## Running it

The page has to be served from a local web server. Opening `index.html` straight from disk (`file://`) will not work, because browsers block both the webcam and image loading there.

Use any of these from the project folder:

- **VS Code:** right-click `index.html` and choose **Open with Live Server** (Live Server extension).
- **Node.js:** `npx serve .`
- **Python:** `python -m http.server`

Then open the address it prints, for example `http://localhost:3000`.

## Using the dashboard

- Hover over a panel to widen it, click it to open it full screen.
- Each opened panel has a control card in the bottom left.
- Go back with the round arrow button on the side of the screen or the **Esc** key.
- Panels you are not looking at pause, so only one sketch runs at full speed at a time.

### On a phone

- Held upright, the three panels are stacked top to bottom. Tap one to open it.
- The controls are hidden in a bottom sheet: tap the round settings button in the bottom left to open or close it.
- The back button sits in the top right.
- Turn the phone sideways for the landscape layout: the panels sit side by side, the buttons move to a column on the right and Settings opens from the left.
- While the camera is on, a round flip button next to **Take photo** switches between the front and back camera. The choice is shared by all three panels; the front camera is mirrored like a selfie, the back camera is not.
- The receipt prints in 4 steps and keeps hanging from the printer at the top of the screen.
- The camera only works over **HTTPS** (or `localhost`). Opening the page on a phone through a local network address such as `http://192.168.x.x:3000` falls back to the photo. Open the live demo (HTTPS) on the phone instead: https://p5js-learning-project.vercel.app/
- Saved PNGs go to the phone's downloads. On iPhone, Safari may show a download or preview prompt first.

## The pieces

### Analog CRT (`sketches/crt/`)

A torus knot, a wireframe globe or nested cubes spin above a retro grid floor. VCR-style text (PLAY, channel, timecode, REC) is drawn on top. The whole frame then goes through a GLSL filter shader (`createFilterShader`) that adds:

- screen curvature (barrel distortion)
- scanlines and an RGB phosphor mask
- color aberration
- noise, line jitter and the occasional glitch band
- glow, flicker, a rolling bright bar and a vignette

| Control                                                   | Effect                                  |
| --------------------------------------------------------- | --------------------------------------- |
| Screen curve, Scanlines, Noise & glitch, Color aberration | Strength of each effect                 |
| Grid size                                                 | Size of the Phosphor grid cells         |
| Torus Knot / Globe / Cube, or keys **1–3**                | Switch shape (and go back to Object)    |
| Object / Camera / Photo                                   | What is on the screen                   |
| CRT / Phosphor                                            | Filter                                  |
| Change photo                                              | Load your own image (switches to Photo) |
| Mouse drag                                                | Rotate the object                       |
| **Take photo** (bottom center), or **S**                  | Capture and save as PNG                 |
| **Take another**                                          | Go back to the live screen              |

**Sources.** **Camera** shows the webcam full screen, mirrored like a selfie, and only runs while the panel is open. **Photo** shows `assets/crt-photo.jpg` or your own image. If camera access is denied, the panel falls back to the photo. The dashboard preview always shows the spinning object.

**Phosphor filter.** A second filter shader splits the picture into tall cells. Each cell becomes one soft, rounded vertical dash in green phosphor, with brightness following the picture and a glow that bleeds from bright areas, like a lo-fi sci-fi video monitor. The CRT effects still apply on top, with the RGB mask and color fringes toned down.

**Take photo.** The finished frame freezes and plays a quick TV snap (about 0.45 s): the picture collapses into a bright line, like an old TV switching off, and springs open again. When it ends, the frame is saved as `analog-crt.png`. It stays on screen, and **S** saves it again. **Take another** returns to the live screen after a short burst of static.

### ASCII Art (`sketches/ascii/`)

1. The photo is shrunk to a columns × rows grid, so each pixel becomes one character.
2. Each pixel's brightness is computed (`0.299R + 0.587G + 0.114B`) and adjusted by contrast and brightness.
3. Brightness picks a character: dark areas become spaces, bright areas become dense characters like `#@`.
4. The rows are typed out one by one in a monospace font.

| Control                                                   | Effect                                                  |
| --------------------------------------------------------- | ------------------------------------------------------- |
| Columns, Contrast, Brightness                             | Detail level and tone                                   |
| Standard / Detailed / Blocks                              | Character set (`.:-=+*#%@`, 70 characters, or `░▒▓█`)   |
| Mono / Color                                              | White text, or each character in the color of its pixel |
| Normal / Invert                                           | Swap dark and bright                                    |
| Camera / Photo                                            | Live webcam, or a still photo                           |
| Landscape / Portrait                                      | Camera crop: 4:3 or 3:4                                 |
| Change photo                                              | Load your own image (switches to Photo)                 |
| **Take photo** / **Save photo** (bottom center), or **S** | Capture and save as PNG                                 |
| **Take another**                                          | Go back to the live camera                              |
| Save TXT                                                  | Save the result as plain text                           |

**Camera.** While the panel is open, the webcam is shown as live ASCII art, mirrored like a selfie. Press **Take photo** to freeze the frame. The rows are then typed out one by one, the same reveal you see when you change the character set. When the reveal finishes, the image is saved as `ascii-art.png`, cropped to the ASCII art without the empty screen around it. The result stays on screen. Changing its style replays the reveal without saving again, and **S** saves it again. **Take another** returns to the live camera without taking a new photo.

In Photo mode the button reads **Save photo**: it replays the reveal on the photo and saves when it finishes. If camera access is denied, the panel falls back to the photo. The camera only runs while the panel is open. The default photo is `assets/photo.jpg`.

### Receipt Barcode (`sketches/receipt/`)

A realtime webcam version of the [receipt image processing sketch by vjthlk](https://editor.p5js.org/vjthlk/sketches/fWbxwrifY), itself inspired by @samdape. The image is split into a grid of cells twice as tall as they are wide. Each cell's brightness picks a Unicode block character from `█` (darkest) to `▏`, or a space (lightest). The characters are drawn large enough to overlap, so they join into vertical barcode lines on a grey `#B9BFC8` background.

The camera only turns on while the panel is open. The dashboard preview and the **Photo** source use `assets/receipt.jpg`. If camera access is denied, the filter falls back to that photo. **Change photo** loads your own image as the Photo source, so the receipt barcode is made from it. The dashboard preview keeps the default photo.

| Control                                                      | Effect                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------- |
| Brightness, Resolution, Spacing                              | Same three sliders as the original sketch                 |
| Camera / Photo                                               | Image source                                              |
| Change photo                                                 | Load your own image (switches to Photo)                   |
| Mirror / Normal, or **M**                                    | Flip the camera image like a mirror                       |
| **Take photo** / **Print receipt** (bottom center), or **S** | Freeze the frame (or the photo) and print it as a receipt |
| **Take another**                                             | Tear off the receipt and go back to the live view         |

**Photo receipt.** Pressing **Take photo** freezes the current frame. A receipt then feeds out of a printer slot at the top of the screen in 5 steps of 320 ms each, like a real thermal printer. It stops when its barcode is exactly in the middle of the screen. The barcode is the captured frame, drawn with the same block characters. The receipt also shows the date and time and the settings used. Everything on it is drawn in code, so no receipt image is needed.

When printing finishes, the receipt is saved as `receipt-barcode.png` (the receipt on a light grey background) and stays on screen. Press **S** to save it again. **Take another** drops the receipt quickly, as if it were torn off the printer, and returns to the live view. It does not take a new photo until you press **Take photo** again. Leaving the panel cancels a print in progress.

Two differences from the original code:

- The block index is clamped. In the original, brightness above 1 gave an index outside the array and drew `undefined`.
- Characters are drawn with the canvas's native `fillText` instead of `text()`. The result looks the same, but it is about 8× faster, which keeps the webcam smooth.

## Project structure

```
index.html                  dashboard markup (3 panels, back + capture buttons)
style.css                   layout, panel animations, control card
js/
  dashboard.js              panel focus/back logic and the shared control UI helpers
  camera.js                 shared webcam helper (start, stop, ready)
  photo-input.js            shared "Change photo" button
sketches/
  crt/
    shaders.js              CRT + Phosphor Grid GLSL shaders
    scene.js                grid floor + 3D shapes
    osd.js                  on-screen display text (PLAY, channel, timecode, REC)
    crt.js                  the sketch: sources, filters, capture, controls
  ascii/
    convert.js              image -> text conversion, row drawing, PNG crop
    ascii.js                the sketch: sources, reveal, capture, controls
  receipt/
    blocks.js               block-character barcode drawing
    paper.js                the printed receipt (paper texture, text, PNG export)
    printer.js              print / drop animation
    receipt.js              the sketch: live filter, photo booth, controls
assets/                     photos and the site icon
libraries/                  p5.js
```

Each sketch is split into small files in its own folder. Helper files attach to a small global namespace (`window.CRT`, `window.ASCII`, `window.RECEIPT`) and are loaded before the main sketch file in `index.html`. No modules or build step are needed.

Each sketch runs in p5's instance mode (`new p5(sketch, element)`), so all three canvases can live on one page. Each sketch registers itself in `window.SKETCHES[id]` with a `setMode(mode)` function. The dashboard calls it with `overview`, `focused` or `hidden`, and the sketch uses it to resize its content, start or stop the camera, and pause when hidden.
