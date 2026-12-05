// SPDX-License-Identifier: MPL-2.0

import { Button, Typography } from "@mui/material";
import { ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import Stack from "@lichtblick/suite-base/components/Stack";
import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";
import { fontMonospace } from "@lichtblick/theme";

import { ALWAYS_ALLOW_SETTING, parseStringList } from "./settingKeys";
import { AgentTool } from "./tools";

/** "always" allows this call and every later call of the same tool */
type Decision = "allow" | "always" | "deny";

export type PendingApproval = {
  /** The tool's name, which "Always allow" remembers */
  tool: string;
  summary: string;
  detail?: string;
  decide: (decision: Decision) => void;
};

const DECLINED = "The user declined this change. Don't try it again; ask what they want instead.";

/** The tools the user chose to always allow, with a setter; kept per browser */
export function useAlwaysAllowed(): [string[], (tools: string[]) => void] {
  const [json, setJson] = useAppConfigurationValue<string>(ALWAYS_ALLOW_SETTING);
  const allowed = useMemo(() => parseStringList(json), [json]);
  return [allowed, (tools) => void setJson(tools.length > 0 ? JSON.stringify(tools) : undefined)];
}

/**
 * Wrap tools that change something. Layout changes run at once: the chat's Undo takes back all
 * of an answer's changes, so asking for each one only gets in the way. Changes Undo can't take
 * back (`ask`: a script runs code, a screenshot shares the tab) wait for the user, unless they
 * chose "Always allow" for that tool. `onApproved` runs right before a change.
 */
export function useApprovedTools(
  tools: readonly AgentTool[],
  onApproved: () => void,
): { tools: AgentTool[]; pending: PendingApproval | undefined } {
  const [pending, setPending] = useState<PendingApproval | undefined>();
  const [alwaysAllowed, setAlwaysAllowed] = useAlwaysAllowed();
  // A ref, so a running answer sees a choice made during it without re-wrapping the tools.
  const alwaysRef = useRef({ allowed: alwaysAllowed, set: setAlwaysAllowed });
  useEffect(() => {
    alwaysRef.current = { allowed: alwaysAllowed, set: setAlwaysAllowed };
  });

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
            if (request.ask === true && !alwaysRef.current.allowed.includes(tool.name)) {
              const decision = signal.aborted
                ? "deny"
                : await new Promise<Decision>((resolve) => {
                    const onAbort = () => {
                      resolve("deny");
                    };
                    signal.addEventListener("abort", onAbort, { once: true });
                    setPending({
                      tool: tool.name,
                      summary: request.summary,
                      detail: request.detail,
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
              const { allowed, set } = alwaysRef.current;
              if (decision === "always" && !allowed.includes(tool.name)) {
                alwaysRef.current.allowed = [...allowed, tool.name];
                set(alwaysRef.current.allowed);
              }
            } else if (signal.aborted) {
              return DECLINED;
            }
            onApproved();
            return await tool.run(input, signal);
          },
        };
      }),
    [onApproved, tools],
  );

  return { tools: wrapped, pending };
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

/** "Always allow …" for the tools that ask today; another tool falls back to its name. */
const ALWAYS_LABELS: Partial<
  Record<string, "alwaysAllowScripts" | "alwaysAllowScreenshots" | "alwaysAllowClips">
> = {
  write_user_script: "alwaysAllowScripts",
  look_at_panel: "alwaysAllowScreenshots",
  record_clip: "alwaysAllowClips",
};

/** The "Always allow …" label for a tool, on the card and in the settings */
export function useAlwaysAllowLabel(): (tool: string) => string {
  const { t } = useTranslation("agentChat");
  return (tool) => {
    const key = ALWAYS_LABELS[tool];
    return key != undefined ? t(key) : t("alwaysAllowTool", { tool });
  };
}

/** What the agent wants to change, with the choices to allow it */
export function ApprovalCard({ pending }: { pending: PendingApproval }): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const alwaysLabel = useAlwaysAllowLabel();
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
            pending.decide("allow");
          }}
        >
          {t("allow")}
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={() => {
            pending.decide("always");
          }}
        >
          {alwaysLabel(pending.tool)}
        </Button>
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
