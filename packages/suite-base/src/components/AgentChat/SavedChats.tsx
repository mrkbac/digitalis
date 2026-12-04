// SPDX-License-Identifier: MPL-2.0

import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import {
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

import { deleteChat, listChats, SavedChat } from "./chatStore";

const log = Logger.getLogger(__filename);

/** Earlier chats, newest first: open one to read or continue it. */
export function SavedChats({
  currentId,
  onOpen,
}: {
  currentId: string | undefined;
  onOpen: (chat: SavedChat) => void;
}): ReactElement {
  const { t, i18n } = useTranslation("agentChat");
  const [chats, setChats] = useState<SavedChat[]>();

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
  return (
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
                onClick={() => {
                  setChats(chats.filter(({ id }) => id !== chat.id));
                  void deleteChat(chat.id).catch((err: unknown) => {
                    log.warn("Could not delete a saved chat", err);
                  });
                }}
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
  );
}
