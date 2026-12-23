// SPDX-License-Identifier: MPL-2.0

import CloseIcon from "@mui/icons-material/Close";
import SpaceDashboardOutlinedIcon from "@mui/icons-material/SpaceDashboardOutlined";
import TopicOutlinedIcon from "@mui/icons-material/TopicOutlined";
import { IconButton, Paper, Typography } from "@mui/material";
import { ReactElement, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { getPanelTypeFromId, PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import { getAllPanelIds } from "@digitalis/suite-base/util/tabLayout";

/** Rows shown at once; typing narrows them down. */
const LIMIT = 8;

/** What the box asks for at the caret: saved questions after a leading "/", panels and topics after "@". */
export type SuggestQuery = { trigger: "/" | "@"; query: string; start: number };

export type Suggestion = {
  /** Unique within one list */
  key: string;
  label: string;
  /** Grey text after the label: the topic's schema or the panel's id */
  detail?: string;
  /** Text that replaces the trigger and the query */
  insert: string;
  /** What the row is; saved questions ("prompt") can be deleted from the list */
  kind: "prompt" | "panel" | "topic";
};

export function suggestQuery(draft: string, caret: number): SuggestQuery | undefined {
  const before = draft.slice(0, caret);
  const slash = /^\/(\S*)$/.exec(before);
  if (slash && caret === draft.length) {
    return { trigger: "/", query: slash[1]!, start: 0 };
  }
  const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  return at ? { trigger: "@", query: at[1]!, start: caret - at[1]!.length - 1 } : undefined;
}

/** Rows containing the query, ignoring case; ones starting with it (after a topic's "/") first. */
export function filterSuggestions(items: readonly Suggestion[], query: string): Suggestion[] {
  const q = query.toLowerCase();
  const matches = items.filter((item) =>
    `${item.label} ${item.detail ?? ""}`.toLowerCase().includes(q),
  );
  const starts = matches.filter((item) => {
    const label = item.label.toLowerCase();
    return label.startsWith(q) || label.startsWith(`/${q}`);
  });
  return [...new Set([...starts, ...matches])].slice(0, LIMIT);
}

/** The box's text with the picked row in place of the trigger and query, and where the caret goes. */
export function applySuggestion(
  draft: string,
  caret: number,
  { trigger, start }: SuggestQuery,
  item: Suggestion,
): { draft: string; caret: number } {
  if (trigger === "/") {
    return { draft: item.insert, caret: item.insert.length };
  }
  const inserted = `${item.insert} `;
  return {
    draft: draft.slice(0, start) + inserted + draft.slice(caret),
    caret: start + inserted.length,
  };
}

const selectTopics = (ctx: MessagePipelineContext) => ctx.sortedTopics;
const selectLayout = (state: LayoutState) => state.selectedLayout?.data;

/**
 * The rows for the query: saved questions for "/", or the layout's panels and the source's topics
 * for "@". A "/" that starts a topic name is a topic being typed, not a request for the list.
 */
export function useSuggestions(
  query: SuggestQuery | undefined,
  prompts: readonly string[],
): Suggestion[] {
  const topics = useMessagePipeline(selectTopics);
  const layout = useCurrentLayoutSelector(selectLayout);
  const panelCatalog = usePanelCatalog();
  const mentionable = useMemo(() => {
    const panels = layout
      ? getAllPanelIds(layout).map((id): Suggestion => {
          const custom = layout.configById[id]?.[PANEL_TITLE_CONFIG_KEY];
          const type = getPanelTypeFromId(id);
          const title =
            typeof custom === "string" && custom !== ""
              ? custom
              : (panelCatalog.getPanelByType(type)?.title ?? type);
          // The same reference as a panel's "Ask the agent".
          return {
            key: `panel:${id}`,
            kind: "panel",
            label: title,
            detail: id,
            insert: `panel "${title}" (${id})`,
          };
        })
      : [];
    return [
      ...panels,
      ...topics.map(
        (topic): Suggestion => ({
          key: `topic:${topic.name}`,
          kind: "topic",
          label: topic.name,
          detail: topic.schemaName,
          // A ROS-style "/name" reads as a topic on its own; anything else needs saying.
          insert: topic.name.startsWith("/") ? topic.name : `topic "${topic.name}"`,
        }),
      ),
    ];
  }, [layout, panelCatalog, topics]);

  if (query == undefined) {
    return [];
  }
  if (query.trigger === "@") {
    return filterSuggestions(mentionable, query.query);
  }
  const typed = `/${query.query}`;
  if (query.query !== "" && topics.some((topic) => topic.name.startsWith(typed))) {
    return [];
  }
  return filterSuggestions(
    prompts.map(
      (prompt): Suggestion => ({ key: prompt, kind: "prompt", label: prompt, insert: prompt }),
    ),
    query.query,
  );
}

const useStyles = makeStyles()((theme) => ({
  list: {
    position: "absolute",
    left: theme.spacing(1),
    right: theme.spacing(1),
    bottom: "100%",
    marginBottom: theme.spacing(-0.5),
    zIndex: theme.zIndex.modal,
    maxHeight: 280,
    overflowY: "auto",
    padding: theme.spacing(0.5, 0),
  },
  heading: { padding: theme.spacing(0.5, 1.5), display: "block" },
  row: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    minHeight: 30,
    padding: theme.spacing(0.25, 0.5, 0.25, 1.5),
    cursor: "pointer",
    fontSize: theme.typography.body2.fontSize,
  },
  deleteIcon: { fontSize: 14 },
  kindIcon: { fontSize: 16, color: theme.palette.text.secondary, flex: "none" },
  active: { backgroundColor: theme.palette.action.selected },
  label: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 1 },
  detail: {
    color: theme.palette.text.secondary,
    fontSize: theme.typography.caption.fontSize,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    flex: 1,
  },
}));

/** The list above the box: the caret keys move through it, and a click or Enter picks a row. */
export function SuggestionList({
  id,
  trigger,
  items,
  active,
  onPick,
  onDelete,
}: {
  /** For the input's aria-controls; rows get `${id}-${index}` */
  id: string;
  trigger: "/" | "@";
  items: readonly Suggestion[];
  active: number;
  onPick: (item: Suggestion) => void;
  onDelete: (item: Suggestion) => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes, cx } = useStyles();
  return (
    <Paper elevation={8} className={classes.list}>
      <Typography variant="caption" color="text.secondary" className={classes.heading}>
        {trigger === "/" ? t("suggestSaved") : t("suggestMention")}
      </Typography>
      <div role="listbox" id={id}>
        {items.map((item, i) => (
          <div
            key={item.key}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            className={cx(classes.row, { [classes.active]: i === active })}
            // Keep the focus in the box.
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            onClick={() => {
              onPick(item);
            }}
          >
            {item.kind === "panel" && <SpaceDashboardOutlinedIcon className={classes.kindIcon} />}
            {item.kind === "topic" && <TopicOutlinedIcon className={classes.kindIcon} />}
            <span className={classes.label} title={item.label}>
              {item.kind === "topic" ? <TopicName name={item.label} /> : item.label}
            </span>
            <span className={classes.detail}>{item.detail}</span>
            {item.kind === "prompt" && (
              <IconButton
                size="small"
                aria-label={t("deletePrompt")}
                onClick={(event) => {
                  event.stopPropagation();
                  onDelete(item);
                }}
              >
                <CloseIcon className={classes.deleteIcon} />
              </IconButton>
            )}
          </div>
        ))}
      </div>
    </Paper>
  );
}
