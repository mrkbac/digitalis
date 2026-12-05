// SPDX-License-Identifier: MPL-2.0

import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import BookmarkAddOutlinedIcon from "@mui/icons-material/BookmarkAddOutlined";
import CloseIcon from "@mui/icons-material/Close";
import StopIcon from "@mui/icons-material/Stop";
import {
  ButtonBase,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { ReactElement, Ref } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

const useStyles = makeStyles()((theme) => ({
  footer: { padding: theme.spacing(1), borderTop: `1px solid ${theme.palette.divider}` },
  queued: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0.25, 0.5, 0.25, 1),
    marginBottom: theme.spacing(0.5),
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.action.hover,
  },
  queuedText: { flex: 1, minWidth: 0, justifyContent: "flex-start", textAlign: "start" },
}));

/** The question box under the chat: send or stop, and saving a question for later chats. */
export function Composer({
  draft,
  onDraftChange,
  onSend,
  onStop,
  queued,
  onQueue,
  onRemoveQueued,
  onSendNow,
  canSend,
  prompts,
  onSavePrompt,
  inputRef,
}: {
  draft: string;
  onDraftChange: (draft: string) => void;
  onSend: (text: string) => void;
  /** Set while the agent answers: then the send button stops it */
  onStop: (() => void) | undefined;
  /** Questions asked while the agent answers, sent after it */
  queued: readonly string[];
  onQueue: (text: string) => void;
  onRemoveQueued: (index: number) => void;
  /** Send at once, stopping a running answer */
  onSendNow: (text: string) => void;
  /** A model or server is ready to answer */
  canSend: boolean;
  /** The saved questions, so a saved one offers no save button */
  prompts: readonly string[];
  onSavePrompt: (prompt: string) => void;
  inputRef: Ref<HTMLTextAreaElement>;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();
  const text = draft.trim();
  const running = onStop != undefined;
  /** Back into the box, to edit it */
  const pullBack = (index: number) => {
    onDraftChange(queued[index] ?? "");
    onRemoveQueued(index);
  };
  const sendButton = (
    <IconButton
      size="small"
      color="primary"
      aria-label={running ? t("queue") : t("send")}
      disabled={text === "" || !canSend}
      onClick={() => {
        (running ? onQueue : onSend)(draft);
      }}
    >
      <ArrowUpwardIcon fontSize="small" />
    </IconButton>
  );
  return (
    <div className={classes.footer}>
      {queued.map((message, index) => (
        <div key={index} className={classes.queued}>
          <Tooltip title={t("editQueued")}>
            <ButtonBase
              className={classes.queuedText}
              onClick={() => {
                pullBack(index);
              }}
            >
              <Typography variant="body2" noWrap>
                {message}
              </Typography>
            </ButtonBase>
          </Tooltip>
          <Tooltip title={t("sendNow")}>
            <IconButton
              size="small"
              aria-label={t("sendNow")}
              disabled={!canSend}
              onClick={() => {
                onRemoveQueued(index);
                onSendNow(message);
              }}
            >
              <ArrowUpwardIcon fontSize="inherit" />
            </IconButton>
          </Tooltip>
          <Tooltip title={t("removeQueued")}>
            <IconButton
              size="small"
              aria-label={t("removeQueued")}
              onClick={() => {
                onRemoveQueued(index);
              }}
            >
              <CloseIcon fontSize="inherit" />
            </IconButton>
          </Tooltip>
        </div>
      ))}
      <TextField
        fullWidth
        multiline
        maxRows={8}
        size="small"
        placeholder={t("placeholder")}
        inputRef={inputRef}
        value={draft}
        onChange={(event) => {
          onDraftChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (!running) {
              onSend(draft);
            } else if (text !== "") {
              // Cmd/Ctrl+Enter interrupts the answer for it; Enter asks it after.
              if (event.metaKey || event.ctrlKey) {
                onSendNow(draft);
                onDraftChange("");
              } else {
                onQueue(draft);
              }
            }
          } else if (event.key === "ArrowUp" && draft === "" && queued.length > 0) {
            event.preventDefault();
            pullBack(queued.length - 1);
          }
        }}
        slotProps={{
          input: {
            endAdornment: (
              <InputAdornment position="end">
                {running ? (
                  <Stack direction="row">
                    <Tooltip title={t("stop")}>
                      <IconButton size="small" aria-label={t("stop")} onClick={onStop}>
                        <StopIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    {sendButton}
                  </Stack>
                ) : (
                  <>
                    {text !== "" && !prompts.includes(text) && (
                      <Tooltip title={t("savePrompt")}>
                        <IconButton
                          size="small"
                          aria-label={t("savePrompt")}
                          onClick={() => {
                            onSavePrompt(text);
                          }}
                        >
                          <BookmarkAddOutlinedIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {sendButton}
                  </>
                )}
              </InputAdornment>
            ),
          },
        }}
      />
    </div>
  );
}
