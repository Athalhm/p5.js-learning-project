/**
 * "Change photo" button shared by all three sketches.
 *
 *   UI.photoButton(box, p, (img) => { ... }, () => canLoadNow);
 *
 * Adds a hidden <input type="file"> and a button that opens it. The chosen file
 * is loaded with p.loadImage(), so onLoad receives a p5.Image.
 * canLoad (optional) can refuse a file, e.g. while an animation is running.
 */
UI.photoButton = function (box, p, onLoad, canLoad) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.hidden = true;
  box.appendChild(input);

  input.addEventListener("change", () => {
    const file = input.files[0];
    input.value = ""; // so picking the same file again still fires "change"
    if (!file) return;
    if (canLoad && !canLoad()) return;
    const url = URL.createObjectURL(file);
    p.loadImage(url, (img) => {
      URL.revokeObjectURL(url);
      onLoad(img);
    });
  });

  return UI.button(box, "Change photo", () => input.click());
};
