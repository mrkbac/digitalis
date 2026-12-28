// SPDX-License-Identifier: MPL-2.0

import { createContext, useContext, useEffect } from "react";

import { pushAll } from "@digitalis/den/collection";
import { useLatest } from "@digitalis/hooks";

import type { Command } from "./commands";

type Contribution = { panelId: string | undefined; getCommands: () => readonly Command[] };

const contributions = new Set<Contribution>();

/** False inside a workspace of its own, e.g. a guide demo: the palette is for the app around it. */
export const ContributeCommandsContext = createContext(true);

/**
 * Offers a component's actions in the command palette while the component is mounted, for actions
 * whose state lives in it. `getCommands` is called when the palette opens and returns what applies
 * then. With a `panelId` they are only offered while that panel is the current one.
 */
export function useContributeCommands(
  getCommands: () => readonly Command[],
  { panelId }: { panelId?: string } = {},
): void {
  const latest = useLatest(getCommands);
  const isEnabled = useContext(ContributeCommandsContext);
  useEffect(() => {
    if (!isEnabled) {
      return;
    }
    const contribution: Contribution = { panelId, getCommands: () => latest.current() };
    contributions.add(contribution);
    return () => {
      contributions.delete(contribution);
    };
  }, [isEnabled, latest, panelId]);
}

/** What mounted components offer: for the panel, or without one for the whole app. */
export function contributedCommands(panelId?: string): Command[] {
  const commands: Command[] = [];
  for (const contribution of contributions) {
    if (contribution.panelId === panelId) {
      pushAll(commands, contribution.getCommands());
    }
  }
  return commands;
}
