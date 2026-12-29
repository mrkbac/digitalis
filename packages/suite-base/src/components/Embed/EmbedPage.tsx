// SPDX-License-Identifier: MPL-2.0

import { Time } from "@foxglove/rostime";
import * as _ from "lodash-es";
import { useEffect, useRef, useState } from "react";

import CssBaseline from "@digitalis/suite-base/components/CssBaseline";
import EmbeddedWorkspace, {
  EmbeddedLayout,
} from "@digitalis/suite-base/components/Embed/EmbeddedWorkspace";
import {
  applyKeybindings,
  unsupportedCommands,
} from "@digitalis/suite-base/components/Embed/embedKeybindings";
import { createEmbedPlayer, playbackOf } from "@digitalis/suite-base/components/Embed/embedPlayer";
import {
  EmbedChannel,
  EmbedDataSource,
  EmbedLayoutParams,
} from "@digitalis/suite-base/components/Embed/embedProtocol";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import {
  LayoutData,
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { defaultPlaybackConfig } from "@digitalis/suite-base/providers/CurrentLayoutProvider/reducers";
import { migratePanelsState } from "@digitalis/suite-base/services/migrateLayout";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { useMediaQuery } from "@digitalis/suite-base/ui";
import { validateLayoutData } from "@digitalis/suite-base/util/layout";

/** A layout file as the app imports one: checked, older formats converted. Throws if invalid. */
function importLayout(data: unknown): LayoutData {
  return migratePanelsState(validateLayoutData(data));
}

function readStored(key: string): LayoutData | undefined {
  try {
    const stored = localStorage.getItem(key);
    const layout = stored == undefined ? undefined : importLayout(JSON.parse(stored));
    // Without panels: stored by an earlier version for a host that gave no layout
    return layout?.layout == undefined ? undefined : layout;
  } catch {
    // Blocked storage or a broken entry: the host's layout replaces it.
    return undefined;
  }
}

function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage is blocked: nothing was stored.
  }
}

/**
 * The layout a host selects: the one it stored under `storageKey` before, unless forced. Undefined
 * without either, for panels that fit the data source.
 */
export function pickLayout(
  params: EmbedLayoutParams,
  origin: string,
): { key: string; layout: EmbeddedLayout | undefined } {
  if (params.layout != undefined) {
    throw new Error("Typed layouts are not supported; pass an exported layout as opaqueLayout");
  }
  // Per host origin: a page can't read the layouts another site's embed stored.
  const key = `embed.layout:${JSON.stringify([origin, params.storageKey])}`;
  const stored = params.force === true ? undefined : readStored(key);
  const given = params.opaqueLayout == undefined ? undefined : importLayout(params.opaqueLayout);
  return { key, layout: stored ?? given };
}

type Playback = {
  seek: (time: Time) => void;
  play: () => void;
  pause: () => void;
  playUntil: (time: Time) => void;
};

/** What the page reaches inside the workspace of one source (`run`). */
type Controls = {
  run: number;
  layout: () => LayoutData | undefined;
  /** Whether the panels are still those made for the source, so the next source gets its own. */
  isAutomatic: () => boolean;
  /** Undefined for panels that fit the source. */
  setLayout: (layout: EmbeddedLayout | undefined) => void;
  setSettings: (state: "open" | "closed") => void;
  toggleSettings: () => void;
  /** Set once the player can play; the host's playback commands wait for it. */
  playback?: Playback;
};

/** The layout once it is someone's, not just made for the open source. */
const selectOwnLayout = ({ selectedLayout }: LayoutState) =>
  selectedLayout?.isAutomatic === true ? undefined : selectedLayout?.data;

/** Inside the workspace: carries out the host's commands and stores the layout as it changes. */
function Driver(props: {
  run: number;
  controls: React.RefObject<Controls | undefined>;
  /** Playback commands that came before the player could play. */
  pending: React.RefObject<((playback: Playback) => void)[]>;
  storageKey: React.RefObject<string | undefined>;
  autoplay: boolean;
}): React.JSX.Element {
  const { run, controls, pending, storageKey, autoplay } = props;
  const seek = useMessagePipeline((ctx) => ctx.seekPlayback);
  const play = useMessagePipeline((ctx) => ctx.startPlayback);
  const pause = useMessagePipeline((ctx) => ctx.pausePlayback);
  const playUntil = useMessagePipeline((ctx) => ctx.playUntil);
  const present = useMessagePipeline((ctx) => ctx.playerState.presence === PlayerPresence.PRESENT);
  const layout = useCurrentLayoutSelector(selectOwnLayout);
  const layoutActions = useCurrentLayoutActions();
  const { sidebarActions } = useWorkspaceActions();

  const played = useRef(false);
  useEffect(() => {
    if (autoplay && present && play && !played.current) {
      played.current = true;
      play();
    }
  }, [autoplay, present, play]);

  useEffect(() => {
    const playback =
      present && seek && play && pause
        ? // Players that can't stop at a time get there by seeking.
          { seek, play, pause, playUntil: playUntil ?? seek }
        : undefined;
    controls.current = {
      run,
      layout: () => layoutActions.getCurrentLayoutState().selectedLayout?.data,
      isAutomatic: () => layoutActions.getCurrentLayoutState().selectedLayout?.isAutomatic === true,
      // Replaces the open layout in place, so the player and its position stay.
      setLayout: (next) => {
        if (!next) {
          if (layoutActions.getCurrentLayoutState().selectedLayout?.isAutomatic !== true) {
            // The built-in panels, which useAutomaticLayout replaces at once
            layoutActions.showAutomaticLayout(defaultLayout);
          }
          return;
        }
        // The tree first and trimmed last: saving configs trims against the tree in the store.
        layoutActions.changePanelLayout({ layout: next.layout, trimConfigById: false });
        layoutActions.savePanelConfigs({
          configs: Object.entries(next.configById).map(([id, config]) => ({
            id,
            config,
            override: true,
          })),
        });
        layoutActions.changePanelLayout({ layout: next.layout, trimConfigById: true });
        layoutActions.overwriteGlobalVariables(next.globalVariables ?? {});
        // Both merge: unset what the new layout lacks.
        const previous = layoutActions.getCurrentLayoutState().selectedLayout?.data?.userNodes;
        layoutActions.setUserScripts({
          ..._.mapValues(previous, () => undefined),
          ...next.userNodes,
        });
        layoutActions.setPlaybackConfig({ ...defaultPlaybackConfig, ...next.playbackConfig });
      },
      setSettings: (state) => {
        sidebarActions.left.setOpen(state === "open");
      },
      toggleSettings: () => {
        sidebarActions.left.setOpen((open) => !open);
      },
      playback,
    };
    if (playback) {
      for (const command of pending.current.splice(0)) {
        command(playback);
      }
    }
  });

  useEffect(() => {
    const key = storageKey.current;
    if (key == undefined || !layout) {
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(layout) ?? "");
    } catch {
      // Storage is blocked: the layout lasts until the page closes.
    }
  }, [layout, storageKey]);

  return <></>;
}

type Shown = {
  /** Bumped to open another source: the workspace starts over with a new player. */
  run: number;
  source?: EmbedDataSource;
  /** The connection of a live source that the host page owns. */
  parentPort?: MessagePort;
  /** The layout the next workspace opens with. */
  layout: EmbeddedLayout | undefined;
  settingsOpen: boolean;
};

/**
 * The page other sites embed in an iframe: one workspace, driven by the host through the embed
 * SDK's messages (see embedProtocol.ts). It follows the host's color scheme (the iframe's
 * `prefers-color-scheme`) and stores nothing but the layouts hosts select by storage key.
 *
 * Seek, play, pause and play-until wait until the player can play, then run in order, so a host
 * may send them as soon as the viewer is ready.
 */
export function EmbedPage(): React.JSX.Element {
  const isDark = useMediaQuery("(prefers-color-scheme: dark)");
  const [shown, setShown] = useState<Shown>({ run: 0, layout: undefined, settingsOpen: false });
  const controls = useRef<Controls>(undefined);
  const pending = useRef<((playback: Playback) => void)[]>([]);
  const storageKey = useRef<string>(undefined);
  const channel = useRef<EmbedChannel>(undefined);

  useEffect(() => {
    let run = 0;
    let endKeybindings: (() => void) | undefined;
    /** The current source's workspace, once it is mounted. */
    const live = () => (controls.current?.run === run ? controls.current : undefined);
    const whenPlayable = (command: (playback: Playback) => void) => {
      const playback = live()?.playback;
      if (playback) {
        command(playback);
      } else {
        pending.current.push(command);
      }
    };
    const embed = new EmbedChannel(window.parent, {
      setDataSource: (source, parentPort) => {
        // A new source keeps the layout as the user changed it.
        const workspace = live();
        const layout = workspace?.isAutomatic() === true ? undefined : workspace?.layout();
        // Commands queued for the old source don't carry over.
        pending.current.length = 0;
        run += 1;
        const next = run;
        setShown((prev) => ({
          ...prev,
          run: next,
          source,
          parentPort,
          layout: workspace ? layout : prev.layout,
        }));
      },
      selectLayout: (params, origin) => {
        try {
          const { key, layout } = pickLayout(params, origin);
          storageKey.current = key;
          const workspace = live();
          if (workspace) {
            workspace.setLayout(layout);
          } else {
            setShown((prev) => ({ ...prev, layout }));
          }
          if (!layout) {
            forget(key); // forced, else there was nothing stored
          }
        } catch (error) {
          embed.error(error instanceof Error ? error.message : String(error));
        }
      },
      setSidebars: (sidebars) => {
        if (sidebars.left == undefined) {
          return;
        }
        live()?.setSettings(sidebars.left);
        const open = sidebars.left === "open";
        setShown((prev) => ({ ...prev, settingsOpen: open }));
      },
      setKeybindings: (keybindings) => {
        endKeybindings?.();
        endKeybindings = applyKeybindings(keybindings, {
          onCustom: (id) => {
            embed.keybindingTriggered(id);
          },
          toggleSettings: () => live()?.toggleSettings(),
        });
        const unsupported = unsupportedCommands(keybindings);
        if (unsupported.length > 0) {
          embed.error(
            `Keybindings for these commands are not supported: ${unsupported.join(", ")}`,
          );
        }
      },
      getLayout: () => controls.current?.layout(),
      seek: (time) => {
        whenPlayable((playback) => {
          playback.seek(time);
        });
      },
      play: () => {
        whenPlayable((playback) => {
          playback.play();
        });
      },
      pause: () => {
        whenPlayable((playback) => {
          playback.pause();
        });
      },
      playUntil: (time) => {
        whenPlayable((playback) => {
          playback.playUntil(time);
        });
      },
    });
    channel.current = embed;
    window.addEventListener("message", embed.handle);
    embed.start();
    return () => {
      window.removeEventListener("message", embed.handle);
      endKeybindings?.();
    };
  }, []);

  const { run, source, parentPort, layout, settingsOpen } = shown;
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
                return await createEmbedPlayer(source, parentPort);
              } catch (error) {
                channel.current?.error(error instanceof Error ? error.message : String(error));
                return undefined;
              }
            }}
            layout={layout}
            settingsOpen={settingsOpen}
            startTime={playback.startTime}
            keyboardScope="page"
          >
            <Driver
              run={run}
              controls={controls}
              pending={pending}
              storageKey={storageKey}
              autoplay={playback.autoplay}
            />
          </EmbeddedWorkspace>
        </div>
      </CssBaseline>
    </ThemeProvider>
  );
}
