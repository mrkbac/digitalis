// SPDX-License-Identifier: MPL-2.0

import { CircularProgress, IconButton, ListItemText, MenuItem, Tooltip } from "@mui/material";
import { ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { Menu } from "@digitalis/suite-base/components/BackClosable";

import { formatContext } from "./models";

/** How full the context is: muted below 70%, a warning to 90%, then an error. */
export function meterLevel(fraction: number): "normal" | "warning" | "error" {
  return fraction >= 0.9 ? "error" : fraction >= 0.7 ? "warning" : "normal";
}

const SIZE = 18;

const useStyles = makeStyles<{ level: "normal" | "warning" | "error" }>()((theme, { level }) => ({
  ring: {
    position: "relative",
    width: SIZE,
    height: SIZE,
    color: level === "normal" ? theme.palette.text.secondary : theme.palette[level].main,
    "& > *": { position: "absolute", inset: 0 },
  },
  track: { opacity: 0.25 },
}));

/**
 * A ring by the send button: how much of the model's context the chat fills, from the latest
 * request. The chat summarizes itself before it overflows; this offers that now, or a new chat.
 */
export function ContextMeter({
  used,
  limit,
  onNewChat,
  onCompact,
}: {
  used: number;
  limit: number;
  onNewChat: () => void;
  /** Unset when there is nothing new to summarize, or the agent is busy */
  onCompact?: () => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const [anchor, setAnchor] = useState<HTMLElement | undefined>();
  const fraction = Math.min(1, used / limit);
  const level = meterLevel(fraction);
  const label = t("contextUsed", {
    used: formatContext(used),
    limit: formatContext(limit),
    percent: Math.round(fraction * 100),
  });
  const { classes } = useStyles({ level });
  return (
    <>
      <Tooltip title={label}>
        <IconButton
          size="small"
          aria-label={label}
          onClick={(event) => {
            setAnchor(event.currentTarget);
          }}
        >
          <div className={classes.ring}>
            {/* The track: the whole ring, faint */}
            <CircularProgress
              variant="determinate"
              value={100}
              size={SIZE}
              thickness={5}
              color="inherit"
              className={classes.track}
            />
            {/* Never quite empty, so a new chat's few tokens still show */}
            <CircularProgress
              variant="determinate"
              value={Math.max(4, fraction * 100)}
              size={SIZE}
              thickness={5}
              color="inherit"
            />
          </div>
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchor}
        open={anchor != undefined}
        onClose={() => {
          setAnchor(undefined);
        }}
        anchorOrigin={{ vertical: "top", horizontal: "right" }}
        transformOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <MenuItem disabled dense>
          {label}
        </MenuItem>
        <MenuItem
          dense
          disabled={onCompact == undefined}
          onClick={() => {
            setAnchor(undefined);
            onCompact?.();
          }}
        >
          <ListItemText primary={t("compactNow")} secondary={t("compactNowHint")} />
        </MenuItem>
        <MenuItem
          dense
          onClick={() => {
            setAnchor(undefined);
            onNewChat();
          }}
        >
          {t("newChat")}
        </MenuItem>
      </Menu>
    </>
  );
}
