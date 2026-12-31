// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { useEffect, useRef, useState } from "react";

import classes from "./AnimatedThumbnail.module.css";
import { CatalogImage } from "./CatalogImage";
import { readCachedPreview } from "./indexFolder";
import type { PreviewFrame } from "./preview";
import { CatalogRecording, PREVIEW_FPS } from "./types";

// Clips shown in several places at once (a row and its popover) are read once. The most recently
// shown clips are kept so scrolling back doesn't read them again. Each is up to ~120 JPEG frames
// (1-2 MB), and the cache outlives the catalog dialog, so it stays small.
const CLIP_CACHE_LIMIT = 24;
const clips = new Map<string, Promise<PreviewFrame[] | undefined>>();

/** Rows that only scroll past don't load the details of their recordings. */
const DETAILS_DELAY_MS = 150;

async function clipFor(listed: CatalogRecording): Promise<PreviewFrame[] | undefined> {
  const recording = (await listed.loadDetails?.().catch(() => undefined)) ?? listed;
  // A catalog URL lists its clips, and its recordings have no cache key
  if (recording.previews || listed.loadDetails) {
    return recording.previews?.[recording.previewTopics?.[0] ?? ""]?.();
  }
  const key = `${recording.previewKey}|${recording.previewTopics?.[0]}`;
  let clip = clips.get(key);
  if (clip) {
    // Most recently shown last, so eviction drops the least recently shown
    clips.delete(key);
    clips.set(key, clip);
  } else {
    clip = readCachedPreview(recording).catch((err: unknown) => {
      console.warn("Catalog preview cache read failed", err);
      return undefined;
    });
    clips.set(key, clip);
    if (clips.size > CLIP_CACHE_LIMIT) {
      clips.delete(clips.keys().next().value!);
    }
  }
  return await clip;
}

type Props = {
  recording: CatalogRecording;
  className?: string;
  /** Seek by the cursor's horizontal position while hovering. */
  scrub?: boolean;
};

/** A recording's thumbnail that plays its cached preview clip while it is on screen. */
export function AnimatedThumbnail({
  recording,
  className,
  scrub = false,
}: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // The clip of the previous recording plays on until that of an updated one is loaded
  const [clip, setClip] = useState<{ recording: CatalogRecording; frames?: PreviewFrame[] }>();
  const frames = clip?.frames;
  const isLoaded = frames != undefined && clip?.recording === recording;
  const [index, setIndex] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number>();

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry?.isIntersecting ?? false);
    });
    observer.observe(ref.current!);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!visible || isLoaded) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      const loaded = await clipFor(recording);
      if (!cancelled) {
        setClip({ recording, frames: loaded });
      }
    };
    const timer = setTimeout(() => void load(), recording.loadDetails ? DETAILS_DELAY_MS : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, isLoaded, recording]);

  useEffect(() => {
    setIndex(0);
  }, [frames]);

  useEffect(() => {
    if (!visible || !frames || frames.length < 2 || hoverIndex != undefined) {
      return;
    }
    const timer = setInterval(() => {
      setIndex((i) => (i + 1) % frames.length);
    }, 1000 / PREVIEW_FPS);
    return () => {
      clearInterval(timer);
    };
  }, [visible, frames, hoverIndex]);

  const src = frames?.[hoverIndex ?? index]?.url ?? recording.thumbnail;
  return (
    <div
      ref={ref}
      className={cx(classes.root, scrub && frames != undefined && classes.scrub, className)}
      onMouseMove={
        scrub && frames && frames.length > 0
          ? (event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const ratio = (event.clientX - rect.left) / rect.width;
              setHoverIndex(
                Math.min(frames.length - 1, Math.max(0, Math.floor(ratio * frames.length))),
              );
            }
          : undefined
      }
      onMouseLeave={() => {
        setHoverIndex(undefined);
      }}
    >
      {src != undefined && <CatalogImage src={src} className={classes.image} />}
    </div>
  );
}
