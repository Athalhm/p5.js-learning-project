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
 * The camera asks for 640×480, which is plenty for these effects.
 */
window.Camera = {
  create({ isWanted, onStatus, onReady, onFail } = {}) {
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.style.display = "none";
    document.body.appendChild(video);

    let stream = null;
    let requesting = false;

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
        if (onStatus) onStatus();
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 } },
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
      },

      stop() {
        if (stream) stream.getTracks().forEach((t) => t.stop());
        stream = null;
        video.srcObject = null;
      },
    };
    return cam;
  },
};
