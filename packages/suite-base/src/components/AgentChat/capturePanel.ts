// SPDX-License-Identifier: MPL-2.0

/** Wide enough to read a plot, small enough to keep a chat's images light. */
const MAX_WIDTH = 1024;

/**
 * A JPEG data URL of what a panel shows right now, cut out of a capture of this tab. Panels draw
 * to WebGL and worker canvases the page can't read back, so the tab capture is the one way that
 * works for every panel. The browser asks the user to share the tab each time, and it needs a
 * recent click (the approval card) to ask at all.
 */
export async function capturePanel(panelId: string): Promise<string> {
  const panel = document.querySelector(`[data-panel-id="${CSS.escape(panelId)}"]`);
  if (!panel) {
    throw new Error(`Panel ${panelId} isn't on screen`);
  }
  const options = {
    video: { displaySurface: "browser" },
    audio: false,
    // Chrome: offer this tab first, so sharing it is one click.
    preferCurrentTab: true,
  } as DisplayMediaStreamOptions;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(options);
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      throw new Error("The user didn't share the tab, or this browser can't capture it");
    }
    throw error;
  }
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    // The panel's place is measured now: the sharing bar can move the page while the user picks.
    const rect = panel.getBoundingClientRect();
    const scaleX = video.videoWidth / window.innerWidth;
    const scaleY = video.videoHeight / window.innerHeight;
    const scale = Math.min(1, MAX_WIDTH / (rect.width * scaleX));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(rect.width * scaleX * scale);
    canvas.height = Math.round(rect.height * scaleY * scale);
    canvas
      .getContext("2d")
      ?.drawImage(
        video,
        rect.left * scaleX,
        rect.top * scaleY,
        rect.width * scaleX,
        rect.height * scaleY,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
}
