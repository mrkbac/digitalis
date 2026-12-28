// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { APP_SHORTCUTS } from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import {
  ButtonBase,
  Divider,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  MenuItem,
} from "@digitalis/suite-base/ui";
import { shortcutLabel } from "@digitalis/suite-base/util/keyboardShortcuts";
import { CheckIcon } from "@digitalis/theme/src/icons";

import { useCompare } from "./CompareContext";
import classes from "./CompareSidePicker.module.css";
import {
  COMPARE_VIEW_CONFIG_KEY,
  CompareLayout,
  CompareView,
  compareSupport,
  resolveCompareView,
} from "./compareView";

const LAYOUTS: readonly CompareLayout[] = ["split", "swipe", "blend", "difference"];

/** Panel toolbar control choosing which compared recording(s) a panel shows */
export function CompareSidePicker(): React.JSX.Element | undefined {
  const { t } = useTranslation("compare");
  const compare = useCompare();
  const panel = useContext(PanelContext);
  const [anchor, setAnchor] = useState<HTMLElement | undefined>(undefined);

  if (!compare || !panel) {
    return undefined;
  }
  const support = compareSupport(panel.type, panel.config);
  if (support.mode === "none") {
    return undefined;
  }
  const view = panel.config[COMPARE_VIEW_CONFIG_KEY] as CompareView | undefined;
  const resolved = resolveCompareView(view, support, compare);
  const shown = resolved.kind === "side" ? [resolved.side] : compare.sides;
  const choose = (next: CompareView) => {
    panel.saveConfig({ [COMPARE_VIEW_CONFIG_KEY]: { ...view, ...next } });
    setAnchor(undefined);
  };
  const isFollowing = resolved.kind === "side" && resolved.followed;
  const followed = compare.sides.find((side) => side.prefix === compare.activeSide);

  return (
    <>
      <ButtonBase
        className={classes.button}
        title={t("showRecordings")}
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
        data-testid="compare-side-picker"
      >
        {shown.map((side) => (
          <span key={side.prefix} className={classes.dot} style={{ backgroundColor: side.color }}>
            {side.label}
          </span>
        ))}
        {isFollowing && <span>{t("followShort")}</span>}
      </ButtonBase>
      <Menu
        anchorEl={anchor}
        open={anchor != undefined}
        onClose={() => {
          setAnchor(undefined);
        }}
        slotProps={{ list: { dense: true } }}
      >
        <ListSubheader>{t("show")}</ListSubheader>
        <MenuItem
          selected={isFollowing}
          onClick={() => {
            choose({ show: "follow" });
          }}
        >
          <ListItemIcon>{isFollowing && <CheckIcon fontSize="small" />}</ListItemIcon>
          <ListItemText
            primary={t("followLayout", { side: followed?.label ?? "" })}
            secondary={t("followHint", {
              key: shortcutLabel(APP_SHORTCUTS, "app.nextCompareSide"),
            })}
          />
        </MenuItem>
        {compare.sides.map((side) => {
          const selected = resolved.kind === "side" && !resolved.followed && resolved.side === side;
          return (
            <MenuItem
              key={side.prefix}
              selected={selected}
              onClick={() => {
                choose({ show: side.prefix });
              }}
            >
              <ListItemIcon>
                <span className={classes.swatch} style={{ backgroundColor: side.color }}>
                  {side.label}
                </span>
              </ListItemIcon>
              <ListItemText primary={side.name} />
              {selected && <CheckIcon fontSize="small" />}
            </MenuItem>
          );
        })}
        <MenuItem
          selected={resolved.kind === "all" && support.mode === "native"}
          onClick={() => {
            choose({ show: "all" });
          }}
        >
          <ListItemIcon>{resolved.kind === "all" && <CheckIcon fontSize="small" />}</ListItemIcon>
          <ListItemText
            primary={t("allSides")}
            secondary={support.mode === "native" ? t("allSidesNative") : undefined}
          />
        </MenuItem>
        {support.mode === "copies" && [
          <Divider key="divider" />,
          <ListSubheader key="layout">{t("layout")}</ListSubheader>,
          ...LAYOUTS.filter((layout) => layout === "split" || support.overlay).map((layout) => {
            const selected = resolved.kind === "all" && resolved.layout === layout;
            return (
              <MenuItem
                key={layout}
                selected={selected}
                onClick={() => {
                  choose({ show: "all", layout });
                }}
              >
                <ListItemIcon>{selected && <CheckIcon fontSize="small" />}</ListItemIcon>
                <ListItemText
                  primary={t(`layout_${layout}`)}
                  secondary={t(`layoutHint_${layout}`)}
                />
              </MenuItem>
            );
          }),
        ]}
      </Menu>
    </>
  );
}
