// SPDX-License-Identifier: MPL-2.0

import { CLIP_FORMATS, ClipStage, clipSlots, fitRect } from "./clipLayout";

/** Wide enough to read a plot, small enough to keep a chat's images light. */
const MAX_WIDTH = 1024;

/** Region Capture (Chrome and Edge); not in TypeScript's DOM types yet. */
type CropTarget = object;
declare const CropTarget: { fromElement: (element: Element) => Promise<CropTarget> } | undefined;
type CroppableTrack = MediaStreamTrack & { cropTo: (target: CropTarget) => Promise<void> };

/** The share prompt gave nothing to record: it was dismissed, or something else was shared. */
export class ShareError extends Error {
  public constructor(
    public readonly reason: "notShared" | "otherSource",
    message: string,
  ) {
    super(message);
    this.name = "ShareError";
  }
}

/**
 * A capture of this tab cropped to a panel, for screenshots and clips. Panels draw to WebGL and
 * worker canvases the page can't read back, so this captures the tab and has the browser crop it
 * to the panel. The crop only works on a capture of this tab, so a shared screen or other tab is
 * never used. The browser asks the user to share each time, and it needs a recent click (the
 * approval card). The caller stops the stream's tracks.
 */
async function captureElementStream(element: Element): Promise<MediaStream> {
  if (typeof CropTarget === "undefined") {
    throw new Error("This browser can't capture a single panel; Chrome and Edge can");
  }
  const target = await CropTarget.fromElement(element);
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
      throw new ShareError(
        "notShared",
        "The user didn't share the tab, or this browser can't capture it",
      );
    }
    throw error;
  }
  const [track] = stream.getVideoTracks() as CroppableTrack[];
  // Rejects for anything but this tab.
  try {
    await track!.cropTo(target);
  } catch {
    stopStream(stream);
    throw new ShareError(
      "otherSource",
      "The user shared something other than this tab, so nothing was captured",
    );
  }
  return stream;
}

/** A panel's element, when it is on screen: panels in a tab that isn't shown aren't. */
function panelElement(panelId: string): HTMLElement {
  const panel = document.querySelector<HTMLElement>(`[data-panel-id="${CSS.escape(panelId)}"]`);
  const rect = panel?.getBoundingClientRect();
  if (!panel || !rect || rect.width === 0 || rect.height === 0) {
    throw new Error(
      `Panel ${panelId} isn't on screen. If it is in a Tab panel, show its tab first: set the Tab panel's activeTabIdx with update_panel_config.`,
    );
  }
  return panel;
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

/**
 * A video element that shows the capture of `element`. The browser captures a frame only when the
 * page repaints, which it doesn't while playback is paused, so an almost invisible pixel over the
 * element changes until the first frame is there.
 */
async function playCapture(stream: MediaStream, element: Element): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  const { x, y } = element.getBoundingClientRect();
  const pixel = document.createElement("div");
  pixel.style.cssText = `position: fixed; left: ${Math.ceil(x)}px; top: ${Math.ceil(y)}px; width: 1px; height: 1px; pointer-events: none; z-index: ${STAGE_Z + 3};`;
  document.body.append(pixel);
  let frameRequest: number;
  let count = 0;
  const repaint = () => {
    pixel.style.background = `rgb(128 128 128 / ${1 + (count++ % 2)}%)`;
    frameRequest = requestAnimationFrame(repaint);
  };
  repaint();
  try {
    await video.play();
  } finally {
    cancelAnimationFrame(frameRequest!);
    pixel.remove();
  }
  return video;
}

/** A JPEG data URL of what a panel shows right now. */
export async function capturePanel(panelId: string): Promise<string> {
  const panel = panelElement(panelId);
  const stream = await captureElementStream(panel);
  try {
    const video = await playCapture(stream, panel);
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
 * Above all app chrome: the playback bar (z-index 100000) and anything else the app floats over
 * the layout must not draw into the clip.
 */
const STAGE_Z = 2147483000;

/** The largest clip of the whole layout; a larger layout is scaled down to it. */
const MAX_LAYOUT_CLIP = { width: 1920, height: 1080 };

/** How long the page takes to make room for the browser's sharing bar */
const SHARE_BAR_MS = 500;

/** Bits per pixel and second: about 4 Mbit/s at 1280×720 */
const BITS_PER_PIXEL = 4.4;

function layoutAreaElement(): HTMLElement {
  const layoutArea = document.querySelector<HTMLElement>('[data-testid="workspace-panels"]');
  if (!layoutArea) {
    throw new Error("No layout is shown");
  }
  return layoutArea;
}

/** The size of a clip of the whole layout, in even numbers, which H.264 needs. */
function layoutClipSize(layoutArea: HTMLElement): { width: number; height: number } {
  const { width, height } = layoutArea.getBoundingClientRect();
  const fitted = fitRect(
    { width: width * devicePixelRatio, height: height * devicePixelRatio },
    { x: 0, y: 0, ...MAX_LAYOUT_CLIP },
    1,
  );
  const even = (value: number) => Math.max(2, value - (value % 2));
  return { width: even(fitted.width), height: even(fitted.height) };
}

/**
 * Lays the panels out at the clip's aspect ratio for as long as it records: each panel moves to a
 * fixed slot of a stage over the layout and draws itself at that size, so a panel squeezed into a
 * thin column still records as a full frame. The stage is as large as fits the layout area, but no
 * larger than the clip in CSS pixels. It follows the layout area when the window resizes: sharing
 * the tab makes Chrome show a bar that shrinks the page right after the stage is laid out.
 * Returns the stage and a function that puts everything back.
 */
function stagePanels({ format, arrangement, panelIds }: ClipStage): {
  stage: HTMLElement;
  unstage: () => void;
} {
  const panels = panelIds.map(panelElement);
  for (const panel of panels) {
    const outer = panel.parentElement?.closest<HTMLElement>("[data-panel-id]");
    if (outer && panels.includes(outer)) {
      throw new Error(
        `${panel.dataset.panelId} is inside ${outer.dataset.panelId}; list one of them, not both`,
      );
    }
  }
  const layoutArea = layoutAreaElement();

  const backdrop = document.createElement("div");
  const stage = document.createElement("div");
  document.body.append(backdrop, stage);

  const restyled = new Map<HTMLElement, string>();
  /** Sets `css` over the element's own style; again replaces the previous `css`. */
  const restyle = (element: HTMLElement, css: string) => {
    if (!restyled.has(element)) {
      restyled.set(element, element.style.cssText);
    }
    element.style.cssText = restyled.get(element)! + css;
  };
  // Ancestors with a z-index (panel roots have 1, app containers 0) would keep a panel under the
  // stage, so they lose it while recording.
  for (const panel of panels) {
    for (let outer = panel.parentElement; outer; outer = outer.parentElement) {
      if (getComputedStyle(outer).zIndex !== "auto") {
        restyle(outer, "z-index: auto;");
      }
    }
  }
  const slots = clipSlots(panels.length, arrangement);
  const place = () => {
    // The stage covers the layout area so the moved panels' empty slots don't show.
    const { x, y, width, height } = layoutArea.getBoundingClientRect();
    const frame = fitRect(CLIP_FORMATS[format], { x, y, width, height }, 1);
    backdrop.style.cssText = `position: fixed; left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px; background: #000; z-index: ${STAGE_Z};`;
    stage.style.cssText = `position: fixed; left: ${frame.x}px; top: ${frame.y}px; width: ${frame.width}px; height: ${frame.height}px; background: #000; z-index: ${STAGE_Z + 1}; pointer-events: none;`;
    panels.forEach((panel, i) => {
      const slot = slots[i]!;
      // Whole pixels, so neighbors share an edge without a gap.
      const x0 = Math.round(frame.x + slot.x * frame.width);
      const y0 = Math.round(frame.y + slot.y * frame.height);
      const x1 = Math.round(frame.x + (slot.x + slot.width) * frame.width);
      const y1 = Math.round(frame.y + (slot.y + slot.height) * frame.height);
      restyle(
        panel,
        `position: fixed; left: ${x0}px; top: ${y0}px; width: ${x1 - x0}px; height: ${y1 - y0}px; right: auto; bottom: auto; z-index: ${STAGE_Z + 2};`,
      );
    });
  };
  place();
  window.addEventListener("resize", place);
  return {
    stage,
    unstage: () => {
      window.removeEventListener("resize", place);
      backdrop.remove();
      stage.remove();
      for (const [element, css] of restyled) {
        element.style.cssText = css;
      }
    },
  };
}

type RecordClipOptions = {
  /** How long to record; without it, until `finish` */
  durationMs?: number;
  /** Called when recording starts, e.g. to start playback */
  onStart: () => void;
  /** Aborting it throws the clip away. */
  signal: AbortSignal;
  /** Aborting it ends the recording early and keeps the clip. */
  finish?: AbortSignal;
};

let isRecording = false;

/**
 * A short video of panels at a fixed size, or of the whole layout as it is on screen: records from
 * when the user shares the tab until `durationMs`, `finish` or the browser's own "Stop sharing".
 * The tab capture is drawn onto a canvas of the clip's size, so the video has that size exactly.
 * Small enough to share: about 4 Mbit/s at 1280×720.
 */
export async function recordClip(
  request: ClipStage | "layout",
  options: RecordClipOptions,
): Promise<Blob> {
  // Two stages at once would each put back the other's styles.
  if (isRecording) {
    throw new Error("A video is already being recorded");
  }
  isRecording = true;
  try {
    return await recordStage(request, options);
  } finally {
    isRecording = false;
  }
}

async function recordStage(
  request: ClipStage | "layout",
  { durationMs, onStart, signal, finish }: RecordClipOptions,
): Promise<Blob> {
  const mimeType = CLIP_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (mimeType == undefined) {
    throw new Error("This browser can't record video");
  }
  const { stage, unstage } =
    request === "layout" ? { stage: layoutAreaElement(), unstage: () => {} } : stagePanels(request);
  let frameRequest: number | undefined;
  let stream: MediaStream | undefined;
  try {
    stream = await captureElementStream(stage);
    // Stop can come while the user answers the share prompt.
    if (signal.aborted) {
      throw new Error("Recording stopped");
    }
    const video = await playCapture(stream, stage);
    if (request === "layout") {
      // The stage keeps its shape when the sharing bar shrinks the page, but the layout doesn't.
      await new Promise((resolve) => setTimeout(resolve, SHARE_BAR_MS));
    }
    const size = request === "layout" ? layoutClipSize(stage) : CLIP_FORMATS[request.format];
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d")!;
    const draw = () => {
      // The stage has the clip's aspect ratio, so this only scales; it letterboxes if the
      // capture's size is off by a pixel, or the window is resized while the layout records.
      const { x, y, width, height } = fitRect(
        video.videoWidth > 0 ? { width: video.videoWidth, height: video.videoHeight } : size,
        { x: 0, y: 0, ...size },
      );
      context.fillStyle = "#000";
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(video, x, y, width, height);
      frameRequest = requestAnimationFrame(draw);
    };
    draw();

    const recorder = new MediaRecorder(canvas.captureStream(30), {
      mimeType,
      videoBitsPerSecond: Math.round(size.width * size.height * BITS_PER_PIXEL),
    });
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
    const timer = durationMs == undefined ? undefined : setTimeout(stop, durationMs);
    signal.addEventListener("abort", stop, { once: true });
    finish?.addEventListener("abort", stop, { once: true });
    // The browser's own "Stop sharing" ends the capture, not the recorder.
    stream.getVideoTracks()[0]?.addEventListener("ended", stop, { once: true });
    // A Stop during video.play() came before the listener; TypeScript keeps the earlier narrowing.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (signal.aborted || finish?.aborted === true) {
      stop();
    }
    await stopped;
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    finish?.removeEventListener("abort", stop);
    // Stop can abort while recording; TypeScript keeps the narrowing from before the await.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (signal.aborted) {
      throw new Error("Recording stopped");
    }
    const clip = new Blob(chunks, { type: mimeType.split(";")[0] });
    // Stopped before the encoder gave its first frame
    if (clip.size === 0) {
      throw new Error("The recording was too short");
    }
    return clip;
  } finally {
    if (frameRequest != undefined) {
      cancelAnimationFrame(frameRequest);
    }
    if (stream) {
      stopStream(stream);
    }
    unstage();
  }
}
