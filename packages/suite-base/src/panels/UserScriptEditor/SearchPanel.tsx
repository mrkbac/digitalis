// SPDX-License-Identifier: MPL-2.0

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  selectMatches,
} from "@codemirror/search";
import type { EditorState } from "@codemirror/state";
import { type EditorView, runScopeHandlers } from "@codemirror/view";
import { type KeyboardEvent, type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ButtonBase, IconButton, InputBase, Paper } from "@digitalis/suite-base/ui";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CloseIcon,
  ExpandMoreIcon,
  RowsIcon,
} from "@digitalis/theme/src/icons";

import classes from "./SearchPanel.module.css";
import {
  changeSearch,
  countMatches,
  replaceShown,
  searchFor,
  searchScope,
  setReplace,
  toggleSearchScope,
} from "./codemirror/searchPanel";

function Toggle({
  isOn,
  title,
  onClick,
  children,
}: {
  isOn: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <ButtonBase
      className={classes.toggle}
      aria-pressed={isOn}
      aria-label={title}
      title={title}
      onClick={onClick}
    >
      {children}
    </ButtonBase>
  );
}

/** Find and replace, laid out like VS Code's. */
export function SearchPanel({
  view,
  state,
}: {
  view: EditorView;
  state: EditorState;
}): React.JSX.Element {
  const { t } = useTranslation("scriptEditor");
  const query = getSearchQuery(state);
  const matches = useMemo(() => countMatches(state), [state]);
  const isReplaceShown = state.field(replaceShown) && !state.readOnly;
  const hasScope = state.field(searchScope) != undefined;

  const toggles = [
    {
      key: "KeyC",
      isOn: query.caseSensitive,
      title: t("matchCase"),
      label: "Aa",
      onClick: () => {
        changeSearch(view, { caseSensitive: !query.caseSensitive });
      },
    },
    {
      key: "KeyW",
      isOn: query.wholeWord,
      title: t("matchWord"),
      label: <u>ab</u>,
      onClick: () => {
        changeSearch(view, { wholeWord: !query.wholeWord });
      },
    },
    {
      key: "KeyR",
      isOn: query.regexp,
      title: t("useRegex"),
      label: ".*",
      onClick: () => {
        changeSearch(view, { regexp: !query.regexp });
      },
    },
  ];

  const onKeyDown = (event: KeyboardEvent, onEnter: () => void) => {
    const toggle =
      event.altKey && !event.shiftKey ? toggles.find(({ key }) => key === event.code) : undefined;
    if (toggle) {
      toggle.onClick();
    } else if (event.key === "Enter" && event.altKey) {
      selectMatches(view);
      view.focus();
    } else if (event.key === "Enter") {
      onEnter();
    } else if (event.key === "Escape") {
      // For the panel around the fields
      return;
    } else if (!runScopeHandlers(view, event.nativeEvent, "search-panel")) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const status =
    query.search === ""
      ? ""
      : matches.count === 0
        ? t("noResults")
        : t("matchPosition", {
            current: matches.current ?? "?",
            count: `${matches.count}${matches.isLimited ? "+" : ""}`,
          });

  return (
    <Paper
      elevation={8}
      role="search"
      className={classes.root}
      // CodeMirror would take keys and pointers here for its own
      onMouseDown={(event) => {
        event.stopPropagation();
        // The buttons leave the focus, and with it a phone's keyboard, where it is
        if (!(event.target as Element).closest("input")) {
          event.preventDefault();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeSearchPanel(view);
          view.focus();
        }
      }}
    >
      {!state.readOnly && (
        <IconButton
          size="small"
          className={classes.expand}
          aria-expanded={isReplaceShown}
          aria-label={t("toggleReplace")}
          title={t("toggleReplace")}
          onClick={() => {
            setReplace(!isReplaceShown)(view);
          }}
        >
          {isReplaceShown ? (
            <ExpandMoreIcon fontSize="small" />
          ) : (
            <ChevronRightIcon fontSize="small" />
          )}
        </IconButton>
      )}
      <div className={classes.rows}>
        <div className={classes.row}>
          <InputBase
            autoFocus
            className={classes.field}
            placeholder={t("find")}
            value={query.search}
            error={query.search !== "" && !query.valid}
            inputProps={{
              // Where CodeMirror puts the focus when the panel is opened again
              "main-field": "true",
              "aria-label": t("find"),
              autoCapitalize: "off",
              autoCorrect: "off",
              spellCheck: false,
              onFocus: (event) => {
                event.target.select();
              },
            }}
            onChange={(event) => {
              searchFor(view, event.target.value);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, () => {
                (event.shiftKey ? findPrevious : findNext)(view);
              });
            }}
            endAdornment={toggles.map(({ key, isOn, title, label, onClick }) => (
              <Toggle key={key} isOn={isOn} title={title} onClick={onClick}>
                {label}
              </Toggle>
            ))}
          />
          <div className={classes.buttons}>
            <span className={classes.status} role="status">
              {status}
            </span>
            <IconButton
              size="small"
              title={t("previousMatch")}
              aria-label={t("previousMatch")}
              disabled={matches.count === 0}
              onClick={() => {
                findPrevious(view);
              }}
            >
              <ArrowUpIcon fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              title={t("nextMatch")}
              aria-label={t("nextMatch")}
              disabled={matches.count === 0}
              onClick={() => {
                findNext(view);
              }}
            >
              <ArrowDownIcon fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              title={t("findInSelection")}
              aria-label={t("findInSelection")}
              aria-pressed={hasScope}
              color={hasScope ? "primary" : "default"}
              disabled={!hasScope && state.selection.main.empty}
              onClick={() => {
                toggleSearchScope(view);
              }}
            >
              <RowsIcon fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              title={t("closeSearch")}
              aria-label={t("closeSearch")}
              onClick={() => {
                closeSearchPanel(view);
                view.focus();
              }}
            >
              <CloseIcon fontSize="small" />
            </IconButton>
          </div>
        </div>
        {isReplaceShown && (
          <div className={classes.row}>
            <InputBase
              className={classes.field}
              placeholder={t("replace")}
              value={query.replace}
              inputProps={{
                "aria-label": t("replace"),
                autoCapitalize: "off",
                autoCorrect: "off",
                spellCheck: false,
              }}
              onChange={(event) => {
                changeSearch(view, { replace: event.target.value });
              }}
              onKeyDown={(event) => {
                onKeyDown(event, () => {
                  (event.metaKey || event.ctrlKey ? replaceAll : replaceNext)(view);
                });
              }}
            />
            <ButtonBase
              className={classes.action}
              onClick={() => {
                replaceNext(view);
              }}
            >
              {t("replace")}
            </ButtonBase>
            <ButtonBase
              className={classes.action}
              onClick={() => {
                replaceAll(view);
              }}
            >
              {t("replaceAll")}
            </ButtonBase>
          </div>
        )}
      </div>
    </Paper>
  );
}
