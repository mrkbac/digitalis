// SPDX-License-Identifier: MPL-2.0

import { Button, Typography } from "@mui/material";
import { ReactElement, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import Stack from "@lichtblick/suite-base/components/Stack";
import { fontMonospace } from "@lichtblick/theme";

import { AgentTool } from "./tools";

type Decision = "once" | "chat" | "deny";

export type PendingApproval = {
  summary: string;
  detail?: string;
  /** No "Allow in this chat": this change asks every time */
  everyTime?: boolean;
  decide: (decision: Decision) => void;
};

const DECLINED = "The user declined this change. Don't try it again; ask what they want instead.";

/**
 * Wrap tools that change something so they ask first: once, or for the rest of this chat. Nothing
 * is allowed for good: an agent-written script runs code, so each chat asks again.
 * `onApproved` runs right before an approved change.
 */
export function useApprovedTools(
  tools: readonly AgentTool[],
  onApproved: () => void,
): { tools: AgentTool[]; pending: PendingApproval | undefined; forgetChat: () => void } {
  const [pending, setPending] = useState<PendingApproval | undefined>();
  const allowedInChat = useRef(new Set<string>());

  const wrapped = useMemo(
    () =>
      tools.map((tool): AgentTool => {
        const { confirm } = tool;
        if (confirm == undefined) {
          return tool;
        }
        return {
          ...tool,
          run: async (input, signal) => {
            const request = confirm(input);
            if (request.everyTime === true || !allowedInChat.current.has(tool.name)) {
              const decision = signal.aborted
                ? "deny"
                : await new Promise<Decision>((resolve) => {
                    const onAbort = () => {
                      resolve("deny");
                    };
                    signal.addEventListener("abort", onAbort, { once: true });
                    setPending({
                      ...request,
                      decide: (choice) => {
                        signal.removeEventListener("abort", onAbort);
                        resolve(choice);
                      },
                    });
                  });
              setPending(undefined);
              // Allow clicked after Stop changes nothing: the user stopped the agent.
              if (decision === "deny" || signal.aborted) {
                return DECLINED;
              }
              if (decision === "chat") {
                allowedInChat.current.add(tool.name);
              }
            }
            onApproved();
            return await tool.run(input, signal);
          },
        };
      }),
    [onApproved, tools],
  );

  const forgetChat = useCallback(() => {
    allowedInChat.current.clear();
  }, []);

  return { tools: wrapped, pending, forgetChat };
}

const useStyles = makeStyles()((theme) => ({
  card: {
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    padding: theme.spacing(1.25),
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(1),
  },
  summary: { fontWeight: 600 },
  detail: {
    margin: 0,
    maxHeight: 180,
    overflow: "auto",
    padding: theme.spacing(0.75, 1),
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.action.hover,
    fontFamily: fontMonospace,
    fontSize: theme.typography.caption.fontSize,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
}));

/** What the agent wants to change, with the choices to allow it */
export function ApprovalCard({ pending }: { pending: PendingApproval }): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  return (
    <div className={classes.card} role="alertdialog" aria-label={pending.summary}>
      <Typography variant="body2" className={classes.summary}>
        {pending.summary}
      </Typography>
      {pending.detail != undefined && <pre className={classes.detail}>{pending.detail}</pre>}
      <Stack direction="row" gap={0.5} flexWrap="wrap">
        <Button
          size="small"
          variant="contained"
          autoFocus
          onClick={() => {
            pending.decide("once");
          }}
        >
          {t("allow")}
        </Button>
        {pending.everyTime !== true && (
          <Button
            size="small"
            onClick={() => {
              pending.decide("chat");
            }}
          >
            {t("allowInChat")}
          </Button>
        )}
        <Button
          size="small"
          color="inherit"
          onClick={() => {
            pending.decide("deny");
          }}
        >
          {t("deny")}
        </Button>
      </Stack>
    </div>
  );
}
