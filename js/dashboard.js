/**
 * 3-panel dashboard.
 * - Overview: 3 panels side by side, hover = the panel grows.
 * - Click a panel: it opens full screen (focused), the other panels are hidden.
 * - Back button / Escape key: return to the overview.
 *
 * Each p5 sketch registers itself in window.SKETCHES[id] = { setMode(mode) }
 * so it can pause (noLoop) while its panel is hidden.
 */
window.SKETCHES = {};

const app = document.getElementById("app");
const panels = Array.from(document.querySelectorAll(".panel"));
const backLeft = document.querySelector(".back-left");
const backRight = document.querySelector(".back-right");

let focusedId = null;

// Sketches can read which panel is open (e.g. for keyboard shortcuts)
window.DASHBOARD = {
  get focused() {
    return focusedId;
  },
};

function panelMode(id) {
  if (!focusedId) return "overview";
  return id === focusedId ? "focused" : "hidden";
}

function setFocus(id) {
  focusedId = id;
  app.classList.toggle("is-focused", Boolean(id));

  for (const panel of panels) {
    const mode = panelMode(panel.dataset.id);
    panel.dataset.state = mode;
    const sketch = window.SKETCHES[panel.dataset.id];
    if (sketch && sketch.setMode) sketch.setMode(mode);
  }

  updateBackButtons();
}

function updateBackButtons() {
  const index = panels.findIndex((p) => p.dataset.id === focusedId);
  const labels = panels.map((p) => p.dataset.label);

  if (index === -1) {
    backLeft.hidden = true;
    backRight.hidden = true;
    return;
  }

  // Hidden panels on the left -> left button; on the right -> right button
  const left = labels.slice(0, index);
  const right = labels.slice(index + 1);

  backLeft.hidden = left.length === 0;
  backRight.hidden = right.length === 0;
  backLeft.querySelector(".back-text").textContent = left.join(" · ");
  backRight.querySelector(".back-text").textContent = right.join(" · ");
  backLeft.setAttribute("aria-label", `Back to all pieces (${left.join(", ")})`);
  backRight.setAttribute("aria-label", `Back to all pieces (${right.join(", ")})`);
}

for (const panel of panels) {
  panel.querySelector(".panel-hit").addEventListener("click", () => setFocus(panel.dataset.id));
}
backLeft.addEventListener("click", () => setFocus(null));
backRight.addEventListener("click", () => setFocus(null));

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && focusedId) setFocus(null);
});

/* ================= Control UI helpers (shared by every sketch) ================= */
window.UI = {
  /** Slider with a label and its value. onInput(value) is called on every change. */
  slider(parent, label, min, max, value, step, onInput) {
    const wrap = document.createElement("label");
    wrap.className = "ctl";
    wrap.innerHTML = `<div class="ctl-top"><span>${label}</span><output></output></div>`;
    const out = wrap.querySelector("output");
    const input = document.createElement("input");
    // step must be set before value, otherwise 0.8 gets rounded to 1
    Object.assign(input, { type: "range", min, max, step });
    input.value = value;
    wrap.appendChild(input);
    parent.appendChild(wrap);

    const render = () => {
      out.textContent = Number(input.value).toFixed(step < 1 ? 1 : 0);
    };
    input.addEventListener("input", () => {
      render();
      onInput(Number(input.value));
    });
    render();
    return input;
  },

  /** Row of choice buttons; only one is active. onSelect(index) when clicked. */
  choice(parent, labels, active, onSelect) {
    const row = document.createElement("div");
    row.className = "ctl-row";
    const buttons = labels.map((text, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ctl-btn" + (i === active ? " active" : "");
      b.textContent = text;
      b.addEventListener("click", () => {
        setActive(i);
        onSelect(i);
      });
      row.appendChild(b);
      return b;
    });
    const setActive = (i) => buttons.forEach((b, j) => b.classList.toggle("active", i === j));
    parent.appendChild(row);
    return { setActive };
  },

  /** A plain button. */
  button(parent, text, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ctl-btn";
    b.textContent = text;
    b.addEventListener("click", onClick);
    let row = parent.lastElementChild;
    // Consecutive buttons share their own row (separate from choice rows)
    if (!row || row.dataset.kind !== "buttons") {
      row = document.createElement("div");
      row.className = "ctl-row";
      row.dataset.kind = "buttons";
      parent.appendChild(row);
    }
    row.appendChild(b);
    return b;
  },

  /** Small hint text. */
  info(parent, html) {
    const p = document.createElement("p");
    p.className = "ctl-info";
    p.innerHTML = html;
    parent.appendChild(p);
    return p;
  },
};
