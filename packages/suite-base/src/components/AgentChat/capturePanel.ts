// SPDX-License-Identifier: MPL-2.0

/** Wide enough to read a plot, small enough to keep a chat's images light. */
const MAX_WIDTH = 1024;

/** Region Capture (Chrome and Edge); not in TypeScript's DOM types yet. */
type CropTarget = object;
declare const CropTarget: { fromElement: (element: Element) => Promise<CropTarget> } | undefined;
type CroppableTrack = MediaStreamTrack & { cropTo: (target: CropTarget) => Promise<void> };

/**
 * A JPEG data URL of what a panel shows right now. Panels draw to WebGL and worker canvases the
 * page can't read back, so this captures the tab and has the browser crop it to the panel. The
 * crop only works on a capture of this tab, so a shared screen or other tab is never sent. The
 * browser asks the user to share each time, and it needs a recent click (the approval card).
 */
export async function capturePanel(panelId: string): Promise<string> {
  const panel = document.querySelector(`[data-panel-id="${CSS.escape(panelId)}"]`);
  const rect = panel?.getBoundingClientRect();
  if (!panel || !rect || rect.width === 0 || rect.height === 0) {
    throw new Error(`Panel ${panelId} isn't on screen`);
  }
  if (typeof CropTarget === "undefined") {
    throw new Error("This browser can't capture a single panel; Chrome and Edge can");
  }
  const target = await CropTarget.fromElement(panel);
  const options = {
    video: { displaySurface: "browser" },
    audio: false,
    // Chrome: offer this tab first, so sharing it is one click, and allow no switch to another.
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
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
    const [track] = stream.getVideoTracks() as CroppableTrack[];
    // Rejects for anything but this tab.
    await track!.cropTo(target).catch(() => {
      throw new Error("The user shared something other than this tab, so nothing was sent");
    });
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error(`Panel ${panelId} isn't visible`);
    }
    const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
}
