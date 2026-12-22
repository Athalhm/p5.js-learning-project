/**
 * The 3D "Object" source of the Analog CRT sketch: a retro grid floor and
 * three green phosphor vector shapes. Every function draws on the WEBGL
 * sketch `p` it receives. Used by sketches/crt/crt.js through window.CRT.scene.
 */
window.CRT = window.CRT || {};

(function () {
  const SHAPE_NAMES = ["Torus Knot", "Globe", "Cube"];

  // Retro grid floor moving toward the camera
  function drawFloor(p, t, s) {
    const y = s * 1.6;
    const spacing = s * 0.5;
    const count = 24;
    const offset = (t * spacing * 0.8) % spacing;

    p.push();
    p.strokeWeight(1);
    for (let i = -count; i <= count; i++) {
      // lines running into the distance
      p.stroke(40, 160, 70, 150);
      p.line(i * spacing, y, -count * spacing, i * spacing, y, spacing * 4);
    }
    for (let j = -count; j <= 4; j++) {
      // cross lines, moving toward the camera
      const z = j * spacing + offset;
      const fade = p.map(z, -count * spacing, spacing * 4, 20, 170);
      p.stroke(40, 160, 70, fade);
      p.line(-count * spacing, y, z, count * spacing, y, z);
    }
    p.pop();
  }

  // Shape 1: (2,3) torus knot, drawn as 3 line strands
  function torusKnot(p, s, t) {
    const P = 2;
    const Q = 3;
    const steps = 400;
    p.push();
    p.noFill();
    for (let strand = 0; strand < 3; strand++) {
      const r = s * (0.38 + strand * 0.07);
      const phase = strand * 0.15 + t * 0.4;
      p.stroke(110 + strand * 40, 255, 140 + strand * 20);
      p.strokeWeight(strand === 1 ? 4 : 2);
      p.beginShape();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * p.TWO_PI;
        const R = s * 0.75 + r * Math.cos(Q * a + phase);
        p.vertex(R * Math.cos(P * a), R * Math.sin(P * a), r * Math.sin(Q * a + phase));
      }
      p.endShape();
    }
    p.pop();
  }

  // Shape 2: wireframe globe + orbit ring
  function globe(p, s) {
    p.push();
    // dark inner sphere hides the back lines (makes it look solid)
    p.noStroke();
    p.fill(2, 16, 7);
    p.sphere(s * 0.97, 24, 16);
    p.noFill();
    p.stroke(120, 255, 150);
    p.strokeWeight(1.5);
    p.sphere(s, 16, 12);
    // tilted orbit ring
    p.rotateX(p.HALF_PI * 0.8);
    p.stroke(180, 255, 190);
    p.strokeWeight(2);
    p.beginShape();
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * p.TWO_PI;
      p.vertex(Math.cos(a) * s * 1.45, Math.sin(a) * s * 1.45, 0);
    }
    p.endShape();
    p.pop();
  }

  // Shape 3: cube inside a cube
  function cube(p, s, t) {
    p.push();
    p.noFill();
    p.stroke(120, 255, 150);
    p.strokeWeight(2.5);
    p.box(s * 1.3);
    p.rotateX(t * 0.9);
    p.rotateZ(t * 0.6);
    p.stroke(190, 255, 200);
    p.strokeWeight(1.5);
    p.box(s * 0.75);
    p.rotateY(t * 1.2);
    p.fill(60, 220, 100, 60);
    p.box(s * 0.35);
    p.pop();
  }

  /**
   * Floor + the chosen shape at the given size and rotation.
   * view = { shape, scale, rotX, rotY }
   */
  function drawScene(p, t, view) {
    const { shape, scale, rotX, rotY } = view;
    drawFloor(p, t, scale);

    p.push();
    p.translate(0, -scale * 0.1, 0);
    p.rotateX(rotX);
    p.rotateY(rotY);
    if (shape === 0) torusKnot(p, scale, t);
    else if (shape === 1) globe(p, scale);
    else cube(p, scale, t);
    p.pop();
  }

  window.CRT.scene = { SHAPE_NAMES, drawScene };
})();
