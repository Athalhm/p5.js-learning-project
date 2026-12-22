/**
 * Shared webcam helper, used by all three sketches.
 *
 *   const cam = Camera.create({
 *     isWanted: () => true,      // still needed once permission is granted?
 *     onStatus: () => {},        // the request has started ("Starting camera…")
 *     onReady: (wanted) => {},   // the stream is playing (or was stopped again if !wanted)
 *     onFail: (reason) => {},    // "unsupported" or "denied"
 *   });
 *   cam.start(); cam.stop(); cam.ready(); cam.video  // hidden <video> element
 *
 * Front / back camera (phones), shared by every panel:
 *   Camera.facing()             // "user" (front) or "environment" (back)
 *   Camera.mirrored()           // true for the front camera (selfie view)
 *   Camera.setFacing(f)         // switch; running cameras restart with the new one
 *   Camera.onFacingChange(fn)   // fn(facing) after a switch
 *   UI.cameraFlipButton(id)     // round flip button next to "Take photo" (mobile only)
 *
 * The camera asks for 640×480, which is plenty for these effects.
 */
(function () {
  let facing = "user";
  const cams = [];
  const listeners = [];

  function create({ isWanted, onStatus, onReady, onFail } = {}) {
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.style.display = "none";
    document.body.appendChild(video);

    let stream = null;
    let requesting = false;
    let pendingRestart = false; // the camera was switched while a request was running

    const cam = {
      video,

      /** True once frames are actually coming in. */
      ready() {
        return !!stream && video.readyState >= 2 && video.videoWidth > 0;
      },

      async start() {
        if (stream || requesting) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          if (onFail) onFail("unsupported");
          return;
        }
        requesting = true;
        pendingRestart = false;
        if (onStatus) onStatus();
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            // "ideal": a device with only one camera simply uses that one
            video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: { ideal: facing } },
            audio: false,
          });
          video.srcObject = stream;
          await video.play();
          // Panel closed (or source changed) while waiting for permission? turn it off again
          const wanted = !isWanted || isWanted();
          if (!wanted) cam.stop();
          if (onReady) onReady(wanted);
        } catch (err) {
          console.warn("Camera failed:", err);
          stream = null;
          if (onFail) onFail("denied");
        } finally {
          requesting = false;
        }
        // Front/back was switched while waiting: open the other camera now
        if (pendingRestart && stream) cam.restart();
      },

      stop() {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        stream = null;
        video.srcObject = null;
      },

      /** Reopen with the current front/back choice (only if it is running). */
      restart() {
        if (requesting) {
          pendingRestart = true;
          return;
        }
        if (!stream) return;
        cam.stop();
        cam.start();
      },
    };
    cams.push(cam);
    return cam;
  }

  function setFacing(f) {
    if (f === facing) return;
    facing = f;
    cams.forEach((cam) => cam.restart());
    listeners.forEach((fn) => fn(facing));
  }

  window.Camera = {
    create,
    setFacing,
    facing: () => facing,
    mirrored: () => facing === "user",
    onFacingChange(fn) {
      listeners.push(fn);
    },
  };

  /**
   * Wires up the round flip button #flip-<id> (index.html; CSS shows it on mobile only).
   * Returns { setVisible(bool) }: the sketch shows it only while the live camera is on.
   */
  window.UI.cameraFlipButton = function (id) {
    const btn = document.getElementById("flip-" + id);
    const label = () =>
      btn.setAttribute("aria-label", facing === "user" ? "Switch to back camera" : "Switch to front camera");

    btn.addEventListener("click", () => {
      setFacing(facing === "user" ? "environment" : "user");
      // restart the spin animation, also on quick repeated taps
      btn.classList.remove("spin");
      void btn.offsetWidth;
      btn.classList.add("spin");
    });
    btn.addEventListener("animationend", () => btn.classList.remove("spin"));
    window.Camera.onFacingChange(label);
    label();

    return {
      setVisible(visible) {
        btn.hidden = !visible;
      },
    };
  };
})();
