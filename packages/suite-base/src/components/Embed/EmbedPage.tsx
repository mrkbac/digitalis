// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";
import { useMediaQuery } from "@mui/material";
import { useEffect, useRef, useState } from "react";

import CssBaseline from "@digitalis/suite-base/components/CssBaseline";
import EmbeddedWorkspace, {
  EmbeddedLayout,
} from "@digitalis/suite-base/components/Embed/EmbeddedWorkspace";
import { createEmbedPlayer, playbackOf } from "@digitalis/suite-base/components/Embed/embedPlayer";
import {
  EmbedChannel,
  EmbedDataSource,
  EmbedLayoutParams,
} from "@digitalis/suite-base/components/Embed/embedProtocol";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import {
  LayoutData,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { migratePanelsState } from "@digitalis/suite-base/services/migrateLayout";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { validateLayoutData } from "@digitalis/suite-base/util/layout";

const EMPTY_LAYOUT: EmbeddedLayout = { configById: {}, layout: undefined };

/** A layout file as the app imports one: checked, older formats converted. Throws if invalid. */
function importLayout(data: unknown): LayoutData {
  return migratePanelsState(validateLayoutData(data));
}

function readStored(key: string): LayoutData | undefined {
  try {
    const stored = localStorage.getItem(key);
    return stored == undefined ? undefined : importLayout(JSON.parse(stored));
  } catch {
    // Blocked storage or a broken entry: the host's layout replaces it.
    return undefined;
  }
}

/** The layout a host selects: the one it stored under `storageKey` before, unless forced. */
export function pickLayout(
  params: EmbedLayoutParams,
  origin: string,
): { key: string; layout: EmbeddedLayout } {
  if (params.layout != undefined) {
    throw new Error("Typed layouts are not supported; pass an exported layout as opaqueLayout");
  }
  // Per host origin: a page can't read the layouts another site's embed stored.
  const key = `embed.layout:${JSON.stringify([origin, params.storageKey])}`;
  const stored = params.force === true ? undefined : readStored(key);
  const given = params.opaqueLayout == undefined ? undefined : importLayout(params.opaqueLayout);
  return { key, layout: stored ?? given ?? EMPTY_LAYOUT };
}

type Controls = {
  layout: () => LayoutData | undefined;
  seek: (time: Time) => void;
  play: () => void;
  pause: () => void;
  playUntil: (time: Time) => void;
};

/** Inside the workspace: carries out the host's commands and stores the layout as it changes. */
function Driver(props: {
  controls: React.RefObject<Controls | undefined>;
  storageKey: string | undefined;
  autoplay: boolean;
}): React.JSX.Element {
  const { controls, storageKey, autoplay } = props;
  const seek = useMessagePipeline((ctx) => ctx.seekPlayback);
  const play = useMessagePipeline((ctx) => ctx.startPlayback);
  const pause = useMessagePipeline((ctx) => ctx.pausePlayback);
  const playUntil = useMessagePipeline((ctx) => ctx.playUntil);
  const present = useMessagePipeline((ctx) => ctx.playerState.presence === PlayerPresence.PRESENT);
  const layout = useCurrentLayoutSelector((state) => state.selectedLayout?.data);

  useEffect(() => {
    controls.current = {
      layout: () => layout,
      seek: (time) => {
        seek?.(time);
      },
      play: () => {
        play?.();
      },
      pause: () => {
        pause?.();
      },
      // Players that can't stop at a time get there by seeking.
      playUntil: (time) => {
        (playUntil ?? seek)?.(time);
      },
    };
  });

  useEffect(() => {
    if (storageKey == undefined || !layout) {
      return;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(layout) ?? "");
    } catch {
      // Storage is blocked: the layout lasts until the page closes.
    }
  }, [layout, storageKey]);

  const played = useRef(false);
  useEffect(() => {
    if (autoplay && present && play && !played.current) {
      played.current = true;
      play();
    }
  }, [autoplay, present, play]);

  return <></>;
}

type Shown = {
  /** Bumped to start the workspace over (another source or layout). */
  run: number;
  source?: EmbedDataSource;
  layout: EmbeddedLayout;
  storageKey?: string;
  settingsOpen: boolean;
};

/**
 * The page other sites embed in an iframe: one workspace, driven by the host through the embed
 * SDK's messages (see embedProtocol.ts). It follows the host's color scheme (the iframe's
 * `prefers-color-scheme`) and stores nothing but the layouts hosts select by storage key.
 */
export function EmbedPage(): React.JSX.Element {
  const isDark = useMediaQuery("(prefers-color-scheme: dark)", { noSsr: true });
  const [shown, setShown] = useState<Shown>({ run: 0, layout: EMPTY_LAYOUT, settingsOpen: false });
  const controls = useRef<Controls>(undefined);
  const channel = useRef<EmbedChannel>(undefined);

  useEffect(() => {
    const restart = (change: Partial<Shown>) => {
      setShown((prev) => ({
        ...prev,
        // A new source keeps the layout as the user changed it.
        layout: controls.current?.layout() ?? prev.layout,
        ...change,
        run: prev.run + 1,
      }));
    };
    const embed = new EmbedChannel(window.parent, {
      setDataSource: (source) => {
        restart({ source });
      },
      selectLayout: (params, origin) => {
        try {
          const { key, layout } = pickLayout(params, origin);
          restart({ layout, storageKey: key });
        } catch (error) {
          embed.error(error instanceof Error ? error.message : String(error));
        }
      },
      setSidebars: (sidebars) => {
        restart({ settingsOpen: sidebars.left === "open" });
      },
      getLayout: () => controls.current?.layout(),
      seek: (time) => controls.current?.seek(time),
      play: () => controls.current?.play(),
      pause: () => controls.current?.pause(),
      playUntil: (time) => controls.current?.playUntil(time),
    });
    channel.current = embed;
    window.addEventListener("message", embed.handle);
    embed.start();
    return () => {
      window.removeEventListener("message", embed.handle);
    };
  }, []);

  const { run, source, layout, storageKey, settingsOpen } = shown;
  const playback = source ? playbackOf(source) : { autoplay: false };
  return (
    <ThemeProvider isDark={isDark}>
      <CssBaseline>
        <div style={{ height: "100vh" }}>
          <EmbeddedWorkspace
            key={run}
            createPlayer={async () => {
              if (!source) {
                return undefined;
              }
              try {
                return await createEmbedPlayer(source);
              } catch (error) {
                channel.current?.error(error instanceof Error ? error.message : String(error));
                return undefined;
              }
            }}
            layout={layout}
            settingsOpen={settingsOpen}
            startTime={playback.startTime}
          >
            <Driver controls={controls} storageKey={storageKey} autoplay={playback.autoplay} />
          </EmbeddedWorkspace>
        </div>
      </CssBaseline>
    </ThemeProvider>
  );
}
