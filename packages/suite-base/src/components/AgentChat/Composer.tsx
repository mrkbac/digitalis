// SPDX-License-Identifier: MPL-2.0

import AddPhotoAlternateOutlinedIcon from "@mui/icons-material/AddPhotoAlternateOutlined";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import BookmarkAddOutlinedIcon from "@mui/icons-material/BookmarkAddOutlined";
import CloseIcon from "@mui/icons-material/Close";
import MicIcon from "@mui/icons-material/Mic";
import MicNoneOutlinedIcon from "@mui/icons-material/MicNoneOutlined";
import StopIcon from "@mui/icons-material/Stop";
import { IconButton, InputBase, Tooltip } from "@mui/material";
import { Dispatch, ReactElement, Ref, SetStateAction, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import { APP_SHORTCUTS } from "@lichtblick/suite-base/components/KeyboardShortcuts/appShortcuts";
import { shortcutLabel } from "@lichtblick/suite-base/util/keyboardShortcuts";

import { ContextMeter } from "./ContextMeter";

/** Big enough to read a screenshot, small enough to keep requests and saved chats light. */
const MAX_IMAGE_SIDE = 1568;

const useStyles = makeStyles()((theme) => ({
  footer: { padding: theme.spacing(1), borderTop: `1px solid ${theme.palette.divider}` },
  box: {
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.background.paper,
    "&:focus-within": { borderColor: theme.palette.primary.main },
  },
  dragging: { borderColor: theme.palette.primary.main, borderStyle: "dashed" },
  input: { padding: theme.spacing(1, 1.25, 0.25), fontSize: theme.typography.body2.fontSize },
  row: { display: "flex", alignItems: "center", gap: 2, padding: theme.spacing(0, 0.5, 0.5) },
  spacer: { flex: 1 },
  images: {
    display: "flex",
    flexWrap: "wrap",
    gap: theme.spacing(0.75),
    padding: theme.spacing(1),
  },
  thumb: {
    position: "relative",
    width: 56,
    height: 56,
    borderRadius: theme.shape.borderRadius,
    overflow: "hidden",
    border: `1px solid ${theme.palette.divider}`,
    "& img": { width: "100%", height: "100%", objectFit: "cover", display: "block" },
  },
  remove: {
    position: "absolute",
    top: 2,
    right: 2,
    padding: 1,
    backgroundColor: theme.palette.background.paper,
    "&:hover": { backgroundColor: theme.palette.background.paper },
  },
  listening: { color: theme.palette.error.main },
}));

/** ↑ in an empty box brings back the last question; anything else keeps the box as it is. */
export function recall(draft: string, lastQuestion: string | undefined): string | undefined {
  return draft === "" && lastQuestion != undefined && lastQuestion !== ""
    ? lastQuestion
    : undefined;
}

/** A JPEG data URL of an image file, scaled down to MAX_IMAGE_SIDE. */
async function readImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (context) {
    // JPEG has no transparency: put see-through parts on white, not black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** The Web Speech API; Chrome, Edge and Safari have it, prefixed. Not in TypeScript's DOM types. */
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  /** Stops without a last result */
  abort: () => void;
};
type RecognitionWindow = {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
const SpeechRecognition =
  typeof window === "undefined"
    ? undefined
    : ((window as RecognitionWindow).SpeechRecognition ??
      (window as RecognitionWindow).webkitSpeechRecognition);

/** Dictation into the box: what is said goes after what is typed, live as it is recognized. */
function useDictation(draft: string, onDraftChange: (draft: string) => void) {
  const [recognition, setRecognition] = useState<Recognition | undefined>();
  useEffect(() => () => recognition?.abort(), [recognition]);
  if (SpeechRecognition == undefined) {
    return undefined;
  }
  return {
    listening: recognition != undefined,
    /** For a send: what is said after it must not land in the emptied box */
    cancel: () => {
      recognition?.abort();
      setRecognition(undefined);
    },
    toggle: () => {
      if (recognition) {
        recognition.stop();
        return;
      }
      const started = new SpeechRecognition();
      started.lang = navigator.language;
      started.interimResults = true;
      started.continuous = true;
      const typed = draft.trimEnd();
      started.onresult = (event) => {
        const said = Array.from(event.results, (result) => result[0]?.transcript ?? "").join("");
        onDraftChange([typed, said.trim()].filter((part) => part !== "").join(" "));
      };
      started.onend = () => {
        setRecognition(undefined);
      };
      started.start();
      setRecognition(started);
    },
  };
}

/**
 * The question box under the chat: send or stop, attach images, dictate, see how full the context
 * is, and save a question for later chats.
 */
export function Composer({
  draft,
  onDraftChange,
  onSend,
  onStop,
  canSend,
  prompts,
  onSavePrompt,
  inputRef,
  lastQuestion,
  images,
  onImagesChange,
  context,
  onNewChat,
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
  /** What ↑ in the empty box brings back */
  lastQuestion: string | undefined;
  /** Images to send with the question, as data URLs */
  images: readonly string[];
  /** Unset when the model takes no images: then none can be attached */
  onImagesChange: Dispatch<SetStateAction<string[]>> | undefined;
  /** Tokens the chat fills of the model's context; unset when unknown */
  context: { used: number; limit: number } | undefined;
  onNewChat: () => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes, cx } = useStyles();
  const [dragging, setDragging] = useState(false);
  const dictation = useDictation(draft, onDraftChange);
  const text = draft.trim();
  const send = () => {
    dictation?.cancel();
    onSend(draft);
  };

  const attach = (files: Iterable<File>) => {
    const picked = [...files].filter((file) => file.type.startsWith("image/"));
    if (onImagesChange == undefined || picked.length === 0) {
      return false;
    }
    void Promise.all(picked.map(readImage)).then((read) => {
      onImagesChange((current) => [...current, ...read]);
    });
    return true;
  };

  return (
    <div className={classes.footer}>
      <div
        className={cx(classes.box, { [classes.dragging]: dragging })}
        onDragOver={(event) => {
          if (onImagesChange && event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={(event) => {
          setDragging(false);
          if (attach(event.dataTransfer.files)) {
            event.preventDefault();
          }
        }}
      >
        {images.length > 0 && (
          <div className={classes.images}>
            {images.map((image, i) => (
              <div key={i} className={classes.thumb}>
                <img src={image} alt={t("attachedImage")} />
                <IconButton
                  size="small"
                  className={classes.remove}
                  aria-label={t("removeImage")}
                  onClick={() => {
                    onImagesChange?.((current) => current.filter((_, j) => j !== i));
                  }}
                >
                  <CloseIcon sx={{ fontSize: 12 }} />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        <InputBase
          fullWidth
          multiline
          maxRows={8}
          className={classes.input}
          placeholder={t("placeholder", {
            shortcut: shortcutLabel(APP_SHORTCUTS, "app.focusAgent"),
          })}
          inputRef={inputRef}
          value={draft}
          onChange={(event) => {
            onDraftChange(event.target.value);
          }}
          onPaste={(event) => {
            if (attach(event.clipboardData.files)) {
              event.preventDefault();
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            } else if (event.key === "ArrowUp") {
              const recalled = recall(draft, lastQuestion);
              if (recalled != undefined) {
                event.preventDefault();
                onDraftChange(recalled);
              }
            }
          }}
        />
        <div className={classes.row}>
          {onImagesChange && (
            <Tooltip title={t("attachImage")}>
              <IconButton size="small" component="label" aria-label={t("attachImage")}>
                <AddPhotoAlternateOutlinedIcon fontSize="small" />
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(event) => {
                    attach(event.target.files ?? []);
                    event.target.value = "";
                  }}
                />
              </IconButton>
            </Tooltip>
          )}
          <div className={classes.spacer} />
          {context && context.used > 0 && context.limit > 0 && (
            <ContextMeter used={context.used} limit={context.limit} onNewChat={onNewChat} />
          )}
          {dictation && (
            <Tooltip title={dictation.listening ? t("stopDictation") : t("dictate")}>
              <IconButton
                size="small"
                aria-label={dictation.listening ? t("stopDictation") : t("dictate")}
                aria-pressed={dictation.listening}
                className={cx({ [classes.listening]: dictation.listening })}
                onClick={dictation.toggle}
              >
                {dictation.listening ? (
                  <MicIcon fontSize="small" />
                ) : (
                  <MicNoneOutlinedIcon fontSize="small" />
                )}
              </IconButton>
            </Tooltip>
          )}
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
                onClick={send}
              >
                <ArrowUpwardIcon fontSize="small" />
              </IconButton>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
