// SPDX-License-Identifier: MPL-2.0

import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import {
  Button,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Tooltip,
  Typography,
} from "@mui/material";
import { ReactElement, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import Logger from "@lichtblick/log";
import { useConfirm } from "@lichtblick/suite-base/hooks/useConfirm";

import { deleteAllChats, deleteChat, listChats, SavedChat } from "./chatStore";

const log = Logger.getLogger(__filename);

/** Earlier chats, newest first: open one to read or continue it. */
export function SavedChats({
  currentId,
  onOpen,
  onDeleted,
}: {
  currentId: string | undefined;
  onOpen: (chat: SavedChat) => void;
  /** After a chat is deleted, or all of them (no id) */
  onDeleted: (id?: string) => void;
}): ReactElement {
  const { t, i18n } = useTranslation("agentChat");
  const [chats, setChats] = useState<SavedChat[]>();
  const [confirm, confirmModal] = useConfirm();

  useEffect(() => {
    let current = true;
    listChats()
      .then((loaded) => {
        if (current) {
          setChats(loaded);
        }
      })
      .catch((err: unknown) => {
        log.warn("Could not read saved chats", err);
        setChats([]);
      });
    return () => {
      current = false;
    };
  }, []);

  if (chats == undefined) {
    return <></>;
  }
  if (chats.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        {t("noSavedChats")}
      </Typography>
    );
  }
  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const deleteAll = async () => {
    const answer = await confirm({
      title: t("deleteAllChatsTitle"),
      prompt: t("deleteAllChatsPrompt"),
      ok: t("deleteAllChats"),
      variant: "danger",
    });
    if (answer !== "ok") {
      return;
    }
    try {
      await deleteAllChats();
      setChats([]);
      onDeleted();
    } catch (err) {
      log.warn("Could not delete the saved chats", err);
    }
  };
  // The row goes once the chat is really gone, so a failed delete leaves it listed.
  const deleteOne = async (id: string) => {
    try {
      await deleteChat(id);
      setChats((current) => current?.filter((chat) => chat.id !== id));
      onDeleted(id);
    } catch (err) {
      log.warn("Could not delete a saved chat", err);
    }
  };
  return (
    <>
      <List dense disablePadding>
        {chats.map((chat) => (
          <ListItem
            key={chat.id}
            disablePadding
            secondaryAction={
              <Tooltip title={t("deleteChat")}>
                <IconButton
                  edge="end"
                  size="small"
                  aria-label={t("deleteChat")}
                  onClick={() => void deleteOne(chat.id)}
                >
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            }
          >
            <ListItemButton
              selected={chat.id === currentId}
              onClick={() => {
                onOpen(chat);
              }}
            >
              <ListItemText
                primary={chat.title || t("untitledChat")}
                secondary={[chat.source, when.format(chat.updatedAt)].filter(Boolean).join(" · ")}
                slotProps={{
                  primary: { noWrap: true },
                  secondary: { noWrap: true },
                }}
              />
            </ListItemButton>
          </ListItem>
        ))}
      </List>
      <Button size="small" color="error" onClick={() => void deleteAll()}>
        {t("deleteAllChats")}
      </Button>
      {confirmModal}
    </>
  );
}
