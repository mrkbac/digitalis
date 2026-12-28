// SPDX-License-Identifier: MPL-2.0

import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import DriveFileRenameOutlineIcon from "@mui/icons-material/DriveFileRenameOutline";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import PushPinIcon from "@mui/icons-material/PushPin";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import SearchIcon from "@mui/icons-material/Search";
import {
  Button,
  IconButton,
  InputAdornment,
  InputBase,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  MenuItem,
  TextField,
  Typography,
} from "@mui/material";
import { ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import Logger from "@digitalis/log";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useConfirm } from "@digitalis/suite-base/hooks/useConfirm";
import { downloadTextFile } from "@digitalis/suite-base/util/download";

import {
  chatFile,
  chatMatches,
  ChatGroup,
  deleteAllChats,
  deleteChat,
  displayTitle,
  groupChats,
  listChats,
  SavedChat,
  updateChat,
} from "./chatStore";

const log = Logger.getLogger(__filename);

const GROUP_LABELS = {
  pinned: "chatsPinned",
  today: "chatsToday",
  yesterday: "chatsYesterday",
  week: "chatsWeek",
  month: "chatsMonth",
  older: "chatsOlder",
} as const satisfies Record<ChatGroup, string>;

const useStyles = makeStyles()((theme) => ({
  search: {
    padding: theme.spacing(0.25, 1),
    marginBottom: theme.spacing(0.5),
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.action.hover,
    fontSize: theme.typography.body2.fontSize,
  },
  subheader: {
    lineHeight: 2.5,
    backgroundColor: theme.palette.background.paper,
    color: theme.palette.text.secondary,
    fontSize: theme.typography.caption.fontSize,
    fontWeight: theme.typography.fontWeightBold,
  },
  // The ⋯ button shows on hover and focus, and always on the open row and on touch screens.
  row: {
    "& .chat-actions": { opacity: 0 },
    "&:hover .chat-actions, &:focus-within .chat-actions, & .chat-actions[aria-expanded='true']": {
      opacity: 1,
    },
    "@media (hover: none)": { "& .chat-actions": { opacity: 1 } },
  },
  rename: { padding: theme.spacing(0.5, 1) },
  danger: {
    color: theme.palette.error.main,
    "& .MuiListItemIcon-root": { color: "inherit" },
  },
}));

/** Earlier chats, pinned first, then by date: search, open, rename, pin, export or delete them. */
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
  const { classes } = useStyles();
  const [chats, setChats] = useState<SavedChat[]>();
  const [search, setSearch] = useState("");
  const [menu, setMenu] = useState<{ anchor: HTMLElement; chat: SavedChat }>();
  const [renaming, setRenaming] = useState<string>();
  const renameNext = useRef<string>(undefined);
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

  const groups = useMemo(
    () => groupChats(chats?.filter((chat) => chatMatches(chat, search)) ?? []),
    [chats, search],
  );
  const when = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }),
    [i18n.language],
  );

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
  const update = async (id: string, change: Pick<SavedChat, "customTitle" | "pinned">) => {
    try {
      const updated = await updateChat(id, change);
      if (updated) {
        setChats((current) => current?.map((chat) => (chat.id === id ? updated : chat)));
      }
    } catch (err) {
      log.warn("Could not change a saved chat", err);
    }
  };
  const closeMenu = () => {
    setMenu(undefined);
  };

  return (
    <>
      <InputBase
        className={classes.search}
        placeholder={t("searchChats")}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
        }}
        inputProps={{ "aria-label": t("searchChats") }}
        startAdornment={
          <InputAdornment position="start">
            <SearchIcon fontSize="small" />
          </InputAdornment>
        }
      />
      {groups.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          {t("noChatsFound")}
        </Typography>
      )}
      <List dense disablePadding>
        {groups.map(({ group, chats: list }) => (
          <li key={group}>
            <List dense disablePadding>
              <ListSubheader disableGutters className={classes.subheader}>
                {t(GROUP_LABELS[group])}
              </ListSubheader>
              {list.map((chat) =>
                renaming === chat.id ? (
                  <ListItem key={chat.id} disablePadding className={classes.rename}>
                    <RenameField
                      chat={chat}
                      onDone={(change) => {
                        setRenaming(undefined);
                        if (change) {
                          void update(chat.id, change);
                        }
                      }}
                    />
                  </ListItem>
                ) : (
                  <ListItem
                    key={chat.id}
                    disablePadding
                    className={classes.row}
                    secondaryAction={
                      <IconButton
                        edge="end"
                        size="small"
                        className="chat-actions"
                        aria-label={t("chatActions")}
                        aria-haspopup="menu"
                        aria-expanded={menu?.chat.id === chat.id}
                        onClick={(event) => {
                          renameNext.current = undefined;
                          setMenu({ anchor: event.currentTarget, chat });
                        }}
                      >
                        <MoreHorizIcon fontSize="small" />
                      </IconButton>
                    }
                  >
                    <ListItemButton
                      selected={chat.id === currentId}
                      onClick={() => {
                        onOpen(chat);
                      }}
                    >
                      <ListItemText
                        primary={displayTitle(chat) || t("untitledChat")}
                        secondary={[chat.source, when.format(chat.updatedAt)]
                          .filter(Boolean)
                          .join(" · ")}
                        slotProps={{
                          primary: { noWrap: true },
                          secondary: { noWrap: true },
                        }}
                      />
                    </ListItemButton>
                  </ListItem>
                ),
              )}
            </List>
          </li>
        ))}
      </List>
      <Menu
        anchorEl={menu?.anchor}
        open={menu != undefined}
        onClose={closeMenu}
        slotProps={{
          transition: {
            // Only now: the closing menu takes the focus back, which would end the renaming
            onExited: () => {
              setRenaming(renameNext.current);
              renameNext.current = undefined;
            },
          },
        }}
      >
        <MenuItem
          onClick={() => {
            renameNext.current = menu?.chat.id;
            closeMenu();
          }}
        >
          <ListItemIcon>
            <DriveFileRenameOutlineIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("renameChat")} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (menu) {
              void update(menu.chat.id, { pinned: menu.chat.pinned !== true });
            }
            closeMenu();
          }}
        >
          <ListItemIcon>
            {menu?.chat.pinned === true ? (
              <PushPinIcon fontSize="small" />
            ) : (
              <PushPinOutlinedIcon fontSize="small" />
            )}
          </ListItemIcon>
          <ListItemText primary={menu?.chat.pinned === true ? t("unpinChat") : t("pinChat")} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (menu) {
              const { text, fileName } = chatFile(menu.chat);
              downloadTextFile(text, fileName);
            }
            closeMenu();
          }}
        >
          <ListItemIcon>
            <FileDownloadOutlinedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("exportChat")} />
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (menu) {
              void deleteOne(menu.chat.id);
            }
            closeMenu();
          }}
          className={classes.danger}
        >
          <ListItemIcon>
            <DeleteOutlineIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("deleteChat")} />
        </MenuItem>
      </Menu>
      <Button size="small" color="error" onClick={() => void deleteAll()}>
        {t("deleteAllChats")}
      </Button>
      {confirmModal}
    </>
  );
}

/** The chat's name, edited in its row: Enter or leaving saves, Escape cancels, empty resets it. */
function RenameField({
  chat,
  onDone,
}: {
  chat: SavedChat;
  /** Undefined when cancelled; else the new name, undefined inside to go back to the first question */
  onDone: (change?: { customTitle: string | undefined }) => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const [name, setName] = useState(displayTitle(chat));
  // Enter and Escape end it, and the blur that follows must not end it again.
  const done = useRef(false);
  const finish = (change?: { customTitle: string | undefined }) => {
    if (!done.current) {
      done.current = true;
      onDone(change);
    }
  };
  const save = () => {
    const trimmed = name.trim();
    finish({ customTitle: trimmed === "" || trimmed === chat.title ? undefined : trimmed });
  };
  return (
    <TextField
      autoFocus
      fullWidth
      size="small"
      variant="standard"
      value={name}
      placeholder={chat.title}
      slotProps={{ htmlInput: { "aria-label": t("renameChat") } }}
      onFocus={(event) => {
        event.target.select();
      }}
      onChange={(event) => {
        setName(event.target.value);
      }}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          save();
        } else if (event.key === "Escape") {
          event.stopPropagation();
          finish();
        }
      }}
    />
  );
}
