// SPDX-License-Identifier: MPL-2.0

import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import BookmarkAddOutlinedIcon from "@mui/icons-material/BookmarkAddOutlined";
import StopIcon from "@mui/icons-material/Stop";
import { IconButton, InputAdornment, TextField, Tooltip } from "@mui/material";
import { ReactElement, Ref } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

const useStyles = makeStyles()((theme) => ({
  footer: { padding: theme.spacing(1), borderTop: `1px solid ${theme.palette.divider}` },
}));

/** The question box under the chat: send or stop, and saving a question for later chats. */
export function Composer({
  draft,
  onDraftChange,
  onSend,
  onStop,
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
  return (
    <div className={classes.footer}>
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
            onSend(draft);
          }
        }}
        slotProps={{
          input: {
            endAdornment: (
              <InputAdornment position="end">
                {onStop ? (
                  <Tooltip title={t("stop")}>
                    <IconButton size="small" aria-label={t("stop")} onClick={onStop}>
                      <StopIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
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
                    <IconButton
                      size="small"
                      color="primary"
                      aria-label={t("send")}
                      disabled={text === "" || !canSend}
                      onClick={() => {
                        onSend(draft);
                      }}
                    >
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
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
