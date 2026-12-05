// SPDX-License-Identifier: MPL-2.0

/** Wide enough to read a plot, small enough to keep a chat's images light. */
const MAX_WIDTH = 1024;

/** Region Capture (Chrome and Edge); not in TypeScript's DOM types yet. */
type CropTarget = object;
declare const CropTarget: { fromElement: (element: Element) => Promise<CropTarget> } | undefined;
type CroppableTrack = MediaStreamTrack & { cropTo: (target: CropTarget) => Promise<void> };

/**
 * A capture of this tab cropped to a panel, for screenshots and clips. Panels draw to WebGL and
 * worker canvases the page can't read back, so this captures the tab and has the browser crop it
 * to the panel. The crop only works on a capture of this tab, so a shared screen or other tab is
 * never used. The browser asks the user to share each time, and it needs a recent click (the
 * approval card). The caller stops the stream's tracks.
 */
async function capturePanelStream(panelId: string): Promise<MediaStream> {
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
  const [track] = stream.getVideoTracks() as CroppableTrack[];
  // Rejects for anything but this tab.
  try {
    await track!.cropTo(target);
  } catch {
    stopStream(stream);
    throw new Error("The user shared something other than this tab, so nothing was captured");
  }
  return stream;
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

/** A JPEG data URL of what a panel shows right now. */
export async function capturePanel(panelId: string): Promise<string> {
  const stream = await capturePanelStream(panelId);
  try {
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
    stopStream(stream);
  }
}

/** MP4 shares inline in more places (chat apps, issue trackers); Chrome before 126 has only WebM. */
const CLIP_TYPES = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

/**
 * A short video of a panel: records from when the user shares the tab, calls `onStart` (to start
 * playback), and stops after `durationMs` or on abort. Small enough to share: about 4 Mbit/s.
 */
export async function recordPanel(
  panelId: string,
  { durationMs, onStart, signal }: { durationMs: number; onStart: () => void; signal: AbortSignal },
): Promise<Blob> {
  const mimeType = CLIP_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (mimeType == undefined) {
    throw new Error("This browser can't record video");
  }
  const stream = await capturePanelStream(panelId);
  try {
    // Stop can come while the user answers the share prompt.
    if (signal.aborted) {
      throw new Error("Recording stopped");
    }
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      chunks.push(event.data);
    };
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        resolve();
      };
    });
    const stop = () => {
      if (recorder.state === "recording") {
        recorder.stop();
      }
    };
    recorder.start();
    onStart();
    const timer = setTimeout(stop, durationMs);
    signal.addEventListener("abort", stop, { once: true });
    await stopped;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    // Stop can abort while recording; TypeScript keeps the narrowing from before the await.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (signal.aborted) {
      throw new Error("Recording stopped");
    }
    return new Blob(chunks, { type: mimeType.split(";")[0] });
  } finally {
    stopStream(stream);
  }
}
