// SPDX-License-Identifier: MPL-2.0

import MoreVertIcon from "@mui/icons-material/MoreVert";
import { Divider, IconButton, ListItemText, Menu, MenuItem, Tooltip } from "@mui/material";
import { useSnackbar } from "notistack";
import { ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";

import { useWorkspaceActions } from "@lichtblick/suite-base/context/Workspace/useWorkspaceActions";
import clipboard from "@lichtblick/suite-base/util/clipboard";

import { ChatMessage } from "./openrouter";

const ACTIVITY_URL = "https://openrouter.ai/activity";

/** The conversation as Markdown, questions and answers only, to paste into notes or a ticket. */
export function chatMarkdown(history: readonly ChatMessage[]): string {
  return history
    .flatMap((message) => {
      if (message.role === "user" && typeof message.content === "string") {
        return [`**You:** ${message.content}`];
      }
      if (message.role === "assistant" && message.content != undefined && message.content !== "") {
        return [message.content];
      }
      return [];
    })
    .join("\n\n");
}

/**
 * Things needed now and then, kept out of the header: copying the chat, adding a server, and for
 * OpenRouter its usage and logging out.
 */
export function ChatMenu({
  history,
  getDebugInfo,
  running,
  onAddServer,
  onLogout,
}: {
  history: readonly ChatMessage[];
  getDebugInfo: () => string;
  running: boolean;
  onAddServer: () => void;
  /** Undefined while the user's own server is in use: then there's no OpenRouter usage or login */
  onLogout?: () => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const { enqueueSnackbar } = useSnackbar();
  const { dialogActions } = useWorkspaceActions();
  const [anchor, setAnchor] = useState<HTMLElement | undefined>();
  const close = () => {
    setAnchor(undefined);
  };
  const copy = (text: string) => {
    close();
    clipboard
      .copy(text)
      .then(() => enqueueSnackbar(t("copied"), { variant: "success" }))
      .catch(() => enqueueSnackbar(t("copyFailed"), { variant: "error" }));
  };
  const empty = history.length === 0;

  return (
    <>
      <Tooltip title={t("more")}>
        <IconButton
          size="small"
          aria-label={t("more")}
          aria-haspopup="menu"
          aria-expanded={anchor != undefined}
          onClick={(event) => {
            setAnchor(event.currentTarget);
          }}
        >
          <MoreVertIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={anchor != undefined} onClose={close}>
        <MenuItem
          disabled={empty}
          onClick={() => {
            copy(chatMarkdown(history));
          }}
        >
          <ListItemText primary={t("copyChat")} secondary={t("copyChatHint")} />
        </MenuItem>
        <MenuItem
          disabled={empty}
          onClick={() => {
            copy(getDebugInfo());
          }}
        >
          <ListItemText primary={t("copyDebugInfo")} secondary={t("copyDebugInfoHint")} />
        </MenuItem>
        {onLogout && (
          <MenuItem
            component="a"
            href={ACTIVITY_URL}
            target="_blank"
            rel="noopener"
            onClick={close}
          >
            <ListItemText primary={t("usage")} secondary={t("usageHint")} />
          </MenuItem>
        )}
        <MenuItem
          disabled={running}
          onClick={() => {
            close();
            onAddServer();
          }}
        >
          <ListItemText primary={t("addServerTitle")} secondary={t("addServerHint")} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            close();
            dialogActions.preferences.open("agent");
          }}
        >
          <ListItemText primary={t("agentSettings")} />
        </MenuItem>
        {onLogout && <Divider />}
        {onLogout && (
          <MenuItem
            disabled={running}
            onClick={() => {
              close();
              onLogout();
            }}
          >
            <ListItemText primary={t("logout")} />
          </MenuItem>
        )}
      </Menu>
    </>
  );
}
