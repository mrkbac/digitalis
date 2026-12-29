// SPDX-License-Identifier: MPL-2.0

import { useEffect } from "react";

import {
  type MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectIsLive } from "@digitalis/suite-base/components/PlayerStatus/usePlayerStatus";
import { PlayerPresence } from "@digitalis/suite-base/players/types";

/** Without a current time the source never connected, so nothing was lost. */
const selectIsConnectionLost = (ctx: MessagePipelineContext) =>
  selectIsLive(ctx) &&
  ctx.playerState.activeData != undefined &&
  (ctx.playerState.presence === PlayerPresence.RECONNECTING ||
    ctx.playerState.presence === PlayerPresence.ERROR);

/**
 * Puts a dot on the installed app's icon when a live connection drops while the user is in another
 * window. It goes away once the connection is back or the user returns.
 */
export function ConnectionBadge(): null {
  const isLost = useMessagePipeline(selectIsConnectionLost);

  useEffect(() => {
    if (!isLost || !("setAppBadge" in navigator) || document.hasFocus()) {
      return undefined;
    }
    // Both reject where there is no icon to mark
    const clear = () => {
      navigator.clearAppBadge().catch(() => {});
    };
    navigator.setAppBadge().catch(() => {});
    window.addEventListener("focus", clear);
    // A closed window can't clear its dot any more
    window.addEventListener("pagehide", clear);
    return () => {
      window.removeEventListener("focus", clear);
      window.removeEventListener("pagehide", clear);
      clear();
    };
  }, [isLost]);

  return null;
}
