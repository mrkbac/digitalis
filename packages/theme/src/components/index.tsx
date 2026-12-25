// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  alertClasses,
  alpha,
  autocompleteClasses,
  buttonClasses,
  Components,
  dialogActionsClasses,
  dialogClasses,
  Fade,
  filledInputClasses,
  inputAdornmentClasses,
  inputBaseClasses,
  inputClasses,
  lighten,
  listSubheaderClasses,
  outlinedInputClasses,
  selectClasses,
  tableCellClasses,
  toggleButtonGroupClasses,
  Theme,
} from "@mui/material";
import { dividerClasses } from "@mui/material/Divider";
import { listClasses } from "@mui/material/List";
import { listItemClasses } from "@mui/material/ListItem";
import { tabsClasses } from "@mui/material/Tabs";

import { CloseIcon, ErrorIcon, InfoIcon, SuccessIcon, WarningIcon } from "../icons";
import { EASE_OUT, hoverTransition, NO_MOTION, popInStyle, riseInStyle } from "../motion";
import { controlHeight, duration, fontSize, fontWeight, iconSize, radius } from "../tokens";
import { customTypography } from "../typography";

const raisedPill = (theme: Theme) => ({
  backgroundColor:
    theme.palette.mode === "dark" ? theme.palette.grey[700] : theme.palette.background.paper,
  boxShadow: theme.palette.elevation.raised,
});

export const components: Components<Theme> = {
  MuiAlert: {
    defaultProps: {
      iconMapping: {
        error: <ErrorIcon fontSize="small" />,
        info: <InfoIcon fontSize="small" />,
        success: <SuccessIcon fontSize="small" />,
        warning: <WarningIcon fontSize="small" />,
      },
    },
    styleOverrides: {
      message: {
        lineHeight: "1.5",
      },
      root: ({ theme }) => ({ padding: theme.spacing(0.5, 1.5) }),
      // The tint and the icon carry the status; the text stays as readable as any other.
      standard: ({ theme }) => {
        const tint = (color: string) => ({
          color: theme.palette.text.primary,
          backgroundColor: alpha(color, 0.12),
        });
        return {
          [`&.${alertClasses.colorWarning}`]: tint(theme.palette.warning.main),
          [`&.${alertClasses.colorError}`]: tint(theme.palette.error.main),
          [`&.${alertClasses.colorInfo}`]: tint(theme.palette.info.main),
          [`&.${alertClasses.colorSuccess}`]: tint(theme.palette.success.main),
        };
      },
    },
  },
  MuiAutocomplete: {
    defaultProps: {
      clearIcon: <CloseIcon fontSize="inherit" />,
      slotProps: {
        clearIndicator: {
          size: "small",
        },
      },
    },
    styleOverrides: {
      root: {
        minWidth: 144,
      },
      inputRoot: ({ theme }) => ({
        [`&.${inputBaseClasses.root}`]: {
          padding: theme.spacing(1, 1.25),

          [`.${autocompleteClasses.input}`]: {
            padding: 0,
          },
          [`&.${inputBaseClasses.sizeSmall}`]: {
            padding: theme.spacing(0.75, 1),
          },
        },
        [`.${autocompleteClasses.input}.${inputClasses.input}.MuiInputBase-adornedEnd`]: {
          paddingRight: theme.spacing(2),
        },
      }),
      clearIndicator: ({ theme }) => ({
        marginRight: theme.spacing(-0.5),
        opacity: theme.palette.action.disabledOpacity,

        ":hover": {
          background: "transparent",
          opacity: 1,
        },
      }),
    },
  },
  MuiAvatar: {
    defaultProps: {
      variant: "rounded",
    },
    styleOverrides: {
      colorDefault: ({ theme }) => ({
        color: "currentColor",
        backgroundColor: theme.palette.action.hover,
      }),
    },
  },
  MuiBadge: {
    styleOverrides: {
      badge: ({ theme }) => ({
        height: 16,
        minWidth: 16,
        padding: theme.spacing(0, 0.25),
        fontFeatureSettings: "normal",
      }),
    },
  },
  MuiBackdrop: {
    styleOverrides: {
      root: ({ theme }) => ({
        backgroundColor: alpha(theme.palette.common.black, 0.4),
      }),
      invisible: {
        backgroundColor: "transparent",
      },
    },
  },
  MuiButton: {
    defaultProps: {
      disableElevation: true,
    },
    styleOverrides: {
      root: {
        whiteSpace: "nowrap",
        flexShrink: 0,
        transition: `${hoverTransition}, scale ${duration.quick}ms ${EASE_OUT}`,
        "&:active": { scale: "0.97", [NO_MOTION]: { scale: "none" } },
        [`& .${buttonClasses.icon} > *:nth-of-type(1)`]: { fontSize: iconSize.base },
      },
      // Secondary actions stay neutral, so that the accent marks the one main action.
      outlined: ({ theme }) => ({
        [`&.${buttonClasses.colorPrimary}`]: {
          color: theme.palette.text.primary,
          borderColor: theme.palette.divider,
          "&:hover": {
            backgroundColor: theme.palette.action.hover,
            borderColor: theme.palette.text.disabled,
          },
          [`&.${buttonClasses.disabled}`]: { color: theme.palette.text.disabled },
        },
      }),
      text: ({ theme }) => ({
        [`&.${buttonClasses.colorPrimary}`]: {
          color: theme.palette.text.primary,
          "&:hover": { backgroundColor: theme.palette.action.hover },
          [`&.${buttonClasses.disabled}`]: { color: theme.palette.text.disabled },
        },
      }),
      contained: ({ theme }) => ({
        [`&.${buttonClasses.colorPrimary}:not(.${buttonClasses.disabled})`]: {
          color: theme.palette.accent.onFill,
          backgroundColor: theme.palette.accent.fill,
          "&:hover": { backgroundColor: lighten(theme.palette.accent.fill, 0.15) },
        },
        [`&.${buttonClasses.colorInherit}`]: {
          backgroundColor: theme.palette.action.focus,
        },
      }),
      sizeSmall: {
        [`&.${buttonClasses.text}`]: {
          fontSize: fontSize.base,
        },
        [`&.${buttonClasses.contained}`]: {
          fontSize: fontSize.base,
        },
        [`&.${buttonClasses.outlined}`]: {
          fontSize: fontSize.base,
        },
      },
      sizeLarge: {
        [`&.${buttonClasses.text}`]: {
          fontSize: fontSize.reading,
        },
        [`&.${buttonClasses.contained}`]: {
          fontSize: fontSize.reading,
        },
        [`&.${buttonClasses.outlined}`]: {
          fontSize: fontSize.reading,
        },
      },
    },
  },
  MuiButtonGroup: {
    defaultProps: {
      disableRipple: true,
      disableFocusRipple: true,
    },
    styleOverrides: {},
  },
  MuiButtonBase: {
    defaultProps: {
      disableRipple: true,
    },
  },
  MuiCard: {
    defaultProps: {
      variant: "outlined",
      square: false,
    },
  },
  MuiCardActionArea: {
    defaultProps: {
      disableRipple: true,
    },
    styleOverrides: {
      focusHighlight: {
        transition: "none",
      },
    },
  },
  MuiCardContent: {
    styleOverrides: {
      root: ({ theme }) => ({
        "&:last-child": {
          paddingBottom: theme.spacing(2),
        },
      }),
    },
  },
  MuiCardHeader: {
    defaultProps: {
      slotProps: {
        title: { variant: "h4" },
      },
    },
    styleOverrides: {
      avatar: {
        marginRight: 0,
      },
      action: {
        alignSelf: "auto",
        marginTop: 0,
        marginRight: 0,
      },
      root: ({ theme }) => ({
        gap: theme.spacing(2),
      }),
    },
  },
  MuiCheckbox: {
    defaultProps: {
      disableRipple: true,
    },
    styleOverrides: {},
  },
  MuiChip: {
    styleOverrides: {
      outlined: ({ theme }) => ({ borderColor: theme.palette.divider }),
      sizeSmall: {
        height: 22,
      },
    },
  },
  MuiCssBaseline: {
    styleOverrides: (theme) => ({
      svg: {
        display: "block",
        maxWidth: "100%",
      },
      a: {
        color: "inherit",
        textDecoration: "none",
      },
      pre: {
        fontFamily: customTypography.fontMonospace,
        backgroundColor: theme.palette.background.default,
        borderRadius: theme.shape.borderRadius,
        padding: theme.spacing(2),
        overflow: "auto",
        color: theme.palette.text.secondary,
        margin: 0,
      },
      code: {
        fontFamily: customTypography.fontMonospace,
      },
    }),
  },
  MuiDialog: {
    defaultProps: {
      slotProps: {
        paper: { elevation: 4 },
      },
    },
    styleOverrides: {
      paper: ({ theme }) => ({
        borderRadius: radius.dialog,
        border: `1px solid ${theme.palette.divider}`,
        ...riseInStyle,
        [`&.${dialogClasses.paperFullScreen}`]: { animation: "none" },
        // Prevent dialog from going underneath window title bar controls on Windows
        maxHeight: `calc(100% - 2 * (env(titlebar-area-height, ${theme.spacing(2)}) + ${theme.spacing(
          2,
        )}))`,
      }),
    },
  },
  MuiDialogActions: {
    styleOverrides: {
      root: ({ theme }) => ({
        gap: theme.spacing(1),
        padding: theme.spacing(3),

        "& > :not(:first-of-type)": {
          marginLeft: "inherit",
        },
      }),
    },
  },
  MuiDialogContent: {
    styleOverrides: {
      root: ({ theme }) => ({
        ...theme.typography.body1,

        [`& + .${dialogActionsClasses.root}`]: {
          paddingTop: 0,
        },
      }),
    },
  },
  MuiDialogTitle: {
    styleOverrides: {
      root: ({ theme }) => theme.typography.h4,
    },
  },
  MuiFab: {
    defaultProps: {
      color: "inherit",
    },
    styleOverrides: {
      root: ({ theme }) => ({
        boxShadow: theme.palette.elevation.float,
      }),
      colorInherit: ({ theme }) => ({
        backgroundColor: theme.palette.background.paper,
      }),
      extended: ({ theme }) => ({
        gap: theme.spacing(1),
      }),
    },
  },
  MuiFilledInput: {
    defaultProps: {
      disableUnderline: true,
    },
    styleOverrides: {
      input: ({ theme }) => ({
        padding: theme.spacing(1, 1.125),
        "&.MuiInputBase-sizeSmall": {
          padding: theme.spacing(0.75, 1),
        },
      }),
      root: ({ theme }) => ({
        borderRadius: theme.shape.borderRadius,

        // The tint alone is too faint to find the field again with the keyboard
        "&:has(:focus-visible)": {
          outline: `1px solid ${theme.palette.primary.main}`,
          outlineOffset: -1,
        },
        "&.Mui-focused": {
          backgroundColor: theme.palette.action.focus,

          [`&.${filledInputClasses.error}`]: {
            backgroundColor: alpha(theme.palette.error.main, theme.palette.action.focusOpacity),
          },
        },
        "&.Mui-disabled": {
          opacity: 0.5,
        },
        "&.Mui-error": {
          backgroundColor: alpha(theme.palette.error.main, theme.palette.action.hoverOpacity),
        },
      }),
    },
  },
  MuiFormControl: {
    defaultProps: {
      variant: "standard",
    },
    styleOverrides: {
      root: {
        [`label[data-shrink=false] + .${inputBaseClasses.formControl}`]: {
          [`.${inputBaseClasses.input}::placeholder`]: {
            opacity: "0.6 !important",
          },
        },
      },
    },
  },
  MuiFormLabel: {
    styleOverrides: {
      root: ({ theme }) => ({
        marginBottom: theme.spacing(0.5),
        fontSize: fontSize.base,
        padding: theme.spacing(0.325, 0),

        [`& + .${inputBaseClasses.root}.${inputClasses.root}`]: {
          marginTop: 0,
        },
      }),
    },
  },
  MuiIconButton: {
    defaultProps: {
      centerRipple: false,
      disableRipple: true,
    },
    styleOverrides: {
      root: ({ theme }) => ({
        borderRadius: theme.shape.borderRadius,
        transition: `${hoverTransition}, scale ${duration.quick}ms ${EASE_OUT}`,
        "&:active": { scale: "0.92", [NO_MOTION]: { scale: "none" } },

        "&:hover": {
          backgroundColor: theme.palette.action.hover,
        },
        "&:focus-visible": {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: -2,
        },
      }),
    },
  },
  MuiInput: {
    defaultProps: {
      disableUnderline: true,
    },
    styleOverrides: {
      root: ({ theme }) => ({
        borderRadius: theme.shape.borderRadius,

        ":hover": {
          backgroundColor: theme.palette.action.hover,
        },
        "&.Mui-focused": {
          backgroundColor: theme.palette.action.focus,

          [`&.${inputClasses.error}`]: {
            backgroundColor: alpha(theme.palette.error.main, theme.palette.action.focusOpacity),
          },
        },
        "&.Mui-error": {
          backgroundColor: alpha(theme.palette.error.main, theme.palette.action.hoverOpacity),
        },
      }),
      input: ({ theme }) => ({
        padding: theme.spacing(1, 1.125),
      }),
      sizeSmall: ({ theme }) => ({
        [`& > .${inputClasses.input}`]: {
          padding: theme.spacing(0.75, 1),
        },
      }),
    },
  },
  MuiInputAdornment: {
    defaultProps: {},
    styleOverrides: {
      root: {
        [`&.${inputAdornmentClasses.filled}`]: {
          [`&.${inputAdornmentClasses.positionStart}, &.${inputAdornmentClasses.positionEnd}`]: {
            [`:not(.${inputAdornmentClasses.hiddenLabel})`]: {
              marginTop: 0,
            },
          },
        },
      },
      positionStart: {
        marginRight: 0,
      },
      positionEnd: {
        marginLeft: 0,
      },
    },
  },
  MuiInputBase: {
    styleOverrides: {
      root: ({ theme }) => ({
        [`&.${inputBaseClasses.adornedStart}`]: {
          paddingInlineStart: theme.spacing(1.25),
        },
        [`&.${inputBaseClasses.adornedEnd}`]: {
          paddingInlineEnd: theme.spacing(1.25),
        },
        [`.${inputBaseClasses.input}.MuiInputBase-adornedStart`]: {
          paddingInlineStart: theme.spacing(1),
        },
        [`.${inputBaseClasses.input}.MuiInputBase-adornedEnd`]: {
          paddingInlineEnd: theme.spacing(1),
        },
      }),
      sizeSmall: ({ theme }) => ({
        [`& > .${inputBaseClasses.input}`]: {
          fontSize: theme.typography.body2.fontSize,
          // With the padding of a small input: controlHeight.base
          height: theme.typography.body2.lineHeight,
          minHeight: theme.typography.body2.lineHeight,
          lineHeight: theme.typography.body2.lineHeight,
        },
        [`&.${inputBaseClasses.adornedStart}`]: {
          paddingInlineStart: theme.spacing(1),
        },
        [`&.${inputBaseClasses.adornedEnd}`]: {
          paddingInlineEnd: theme.spacing(1),
        },
        [`.${inputBaseClasses.input}.MuiInputBase-adornedStart`]: {
          paddingInlineStart: theme.spacing(0.75),
        },
        [`.${inputBaseClasses.input}.MuiInputBase-adornedEnd`]: {
          paddingInlineEnd: theme.spacing(0.75),
        },
      }),
      input: {
        "::placeholder": {
          transition: "none",
          opacity: 0.6,
        },
      },
    },
  },
  MuiInputLabel: {
    defaultProps: {
      disableAnimation: true,
      variant: "standard",
      shrink: false,
    },
    styleOverrides: {
      standard: ({ theme }) => ({
        position: "relative",
        transform: "none",
        fontSize: fontSize.base,
        padding: theme.spacing(0.325, 0),

        [`& + .${inputBaseClasses.root}.${inputClasses.root}`]: {
          marginTop: 0,
        },
      }),
    },
  },
  // Underlined instead of orange, which marks the time, the main action and the selection.
  MuiLink: {
    defaultProps: {
      color: "inherit",
    },
    styleOverrides: {
      root: {
        cursor: "pointer",
      },
    },
  },
  MuiLinearProgress: {
    styleOverrides: {
      colorPrimary: ({ theme }) => ({ backgroundColor: theme.palette.divider }),
      colorSecondary: ({ theme }) => ({ backgroundColor: theme.palette.divider }),
    },
  },
  MuiListItemButton: {
    defaultProps: {
      disableRipple: true,
    },
    styleOverrides: {
      // Rows are rounded and keep a little distance from the edges of their list, as in menus.
      root: ({ theme }) => ({
        transition: "none",
        marginInline: theme.spacing(0.5),
        borderRadius: radius.control,
      }),
    },
  },
  MuiListItemText: {
    styleOverrides: {
      dense: ({ theme }) => ({
        marginTop: theme.spacing(0.25),
        marginBottom: theme.spacing(0.25),
      }),
    },
  },
  MuiListSubheader: {
    defaultProps: {
      disableSticky: true,
    },
    styleOverrides: {
      root: ({ theme }) => ({
        fontFamily: theme.typography.overline.fontFamily,
        fontWeight: fontWeight.medium,
        fontSize: theme.typography.overline.fontSize,
        lineHeight: 3,
        letterSpacing: theme.typography.overline.letterSpacing,
      }),
      sticky: ({ theme }) => ({
        backgroundColor: theme.palette.background.paper,
      }),
    },
  },
  MuiMenu: {
    defaultProps: {
      slots: { transition: Fade },
    },
    styleOverrides: {
      paper: ({ theme }) => ({
        borderRadius: radius.sheet,
        backgroundColor: theme.palette.background.menu,
        border: `1px solid ${theme.palette.divider}`,
        boxShadow: theme.palette.elevation.float,
      }),
      list: ({ theme }) => ({
        ...theme.typography.body1,
        padding: theme.spacing(0.5),

        [`.${listItemClasses.root}, .MuiMenuItem-root`]: {
          borderRadius: radius.item,
        },

        [`&.${listClasses.dense}`]: {
          ...theme.typography.body2,
        },
        [`.${listItemClasses.root} + .${dividerClasses.root}`]: {
          marginTop: theme.spacing(1),
          marginBottom: theme.spacing(1),
        },
        [`.${listSubheaderClasses.sticky}`]: {
          backgroundColor: theme.palette.background.menu,
        },
      }),
    },
  },
  MuiMenuItem: {
    defaultProps: {
      disableRipple: true,
    },
    styleOverrides: {
      root: {
        minHeight: controlHeight.base,
      },
    },
  },
  MuiOutlinedInput: {
    defaultProps: {
      notched: false,
    },
    styleOverrides: {
      // Focus is a thin line with a soft halo, which shows without a heavy frame.
      root: ({ theme }) => ({
        transition: `box-shadow ${duration.quick}ms ease`,
        [`&.${inputBaseClasses.focused}:has(> .${outlinedInputClasses.notchedOutline})`]: {
          boxShadow: `0 0 0 3px ${alpha(theme.palette.primary.main, 0.22)}`,
        },
        [`&.${inputBaseClasses.focused} .${outlinedInputClasses.notchedOutline}`]: {
          borderWidth: 1,
        },
      }),
      input: ({ theme }) => ({
        boxSizing: "content-box",
        padding: theme.spacing(1, 1.25),
      }),
      sizeSmall: ({ theme }) => ({
        [`& > .${outlinedInputClasses.input}`]: {
          padding: theme.spacing(0.75, 1),
        },
      }),
    },
  },
  MuiPaper: {
    defaultProps: {
      elevation: 2,
    },
    styleOverrides: {
      elevation: {
        backgroundImage: "none !important",
      },
    },
  },
  MuiPopover: {
    defaultProps: {
      marginThreshold: 8,
      slots: { transition: Fade },
    },
    styleOverrides: {
      paper: popInStyle,
    },
  },
  MuiRadio: {
    defaultProps: {
      disableRipple: true,
      size: "small",
    },
  },
  MuiSelect: {
    defaultProps: {
      variant: "outlined",
    },
    styleOverrides: {
      standard: ({ theme }) => ({
        [`&.${selectClasses.select}`]: {
          paddingInlineEnd: theme.spacing(4),
        },
        [`& ~ .${selectClasses.icon}`]: {
          right: theme.spacing(0.75),
        },
      }),
    },
  },
  // MUI's default value label uses grey[600], which in the dark palette is the same
  // colour as the sidebar background. Invert text/background so it reads in both themes.
  MuiSlider: {
    styleOverrides: {
      // Only the part up to the thumb is in the accent color
      rail: ({ theme }) => ({ backgroundColor: theme.palette.text.disabled, opacity: 0.6 }),
      valueLabel: ({ theme }) => ({
        backgroundColor: theme.palette.text.primary,
        color: theme.palette.background.paper,
        fontSize: theme.typography.caption.fontSize,
      }),
    },
  },
  MuiSvgIcon: {
    styleOverrides: {
      fontSizeSmall: { fontSize: iconSize.base },
      fontSizeMedium: { fontSize: iconSize.large },
      fontSizeLarge: { fontSize: iconSize.hero },
    },
  },
  MuiTab: {
    styleOverrides: {
      root: ({ theme }) => ({
        "&:not(.Mui-selected):hover": {
          color: theme.palette.text.primary,
        },
      }),
      selected: {},
    },
  },
  MuiTableCell: {
    styleOverrides: {
      head: {
        fontWeight: fontWeight.medium,
      },
      stickyHeader: ({ theme }) => ({
        backgroundColor: theme.palette.background.paper,
      }),
    },
  },
  MuiTableRow: {
    styleOverrides: {
      root: ({ theme }) => ({
        "&.Mui-disabled": {
          [`.${tableCellClasses.root}`]: {
            color: theme.palette.text.disabled,
          },
        },
      }),
    },
  },
  MuiTabs: {
    styleOverrides: {
      vertical: {
        [`.${tabsClasses.indicator}`]: {
          left: 0,
          right: "auto",
        },
      },
    },
  },
  MuiTextField: {
    defaultProps: {
      variant: "outlined",
      color: "primary",
      slotProps: {
        formHelperText: { variant: "standard" },
      },
    },
  },
  // A segmented control: one track, and a raised pill that slides to the selected button.
  MuiToggleButtonGroup: {
    styleOverrides: {
      root: ({ theme }) => ({
        position: "relative",
        padding: 2,
        gap: 2,
        borderRadius: radius.control,
        backgroundColor: theme.palette.action.hover,
        anchorScope: "--selected-segment",

        // Anchored to the selected button: no script, and no layout work while nothing changes.
        "@supports (anchor-scope: --a)": {
          "&:has(> .Mui-selected)::before": {
            content: "''",
            position: "absolute",
            positionAnchor: "--selected-segment",
            top: "anchor(top)",
            left: "anchor(left)",
            width: "anchor-size(width)",
            height: "anchor-size(height)",
            borderRadius: radius.item,
            ...raisedPill(theme),
            transition: `left ${duration.base}ms ${EASE_OUT}, width ${duration.base}ms ${EASE_OUT}`,
            [NO_MOTION]: { transition: "none" },
          },
        },
      }),
      grouped: ({ theme }) => ({
        [`&.${toggleButtonGroupClasses.grouped}`]: {
          margin: 0,
          border: 0,
          borderRadius: radius.item,
          color: theme.palette.text.secondary,
          paddingBlock: theme.spacing(0.5),
          zIndex: 1,
          transition: hoverTransition,

          "&.Mui-selected, &.Mui-selected:hover": {
            anchorName: "--selected-segment",
            color: theme.palette.text.primary,
            ...raisedPill(theme),
            "@supports (anchor-scope: --a)": { background: "none", boxShadow: "none" },
          },
        },
      }),
    },
  },
  MuiToggleButton: {
    defaultProps: {
      disableRipple: true,
    },
    styleOverrides: {
      root: ({ theme }) => ({
        "&:active": {
          backgroundColor: alpha(theme.palette.text.primary, theme.palette.action.activatedOpacity),
        },
        "&.Mui-selected:active": {
          backgroundColor: alpha(
            theme.palette.primary.main,
            theme.palette.action.selectedOpacity + theme.palette.action.activatedOpacity,
          ),
        },
      }),
    },
  },
  MuiToolbar: {
    styleOverrides: {
      root: {
        justifyContent: "space-between",
      },
    },
  },
  MuiTooltip: {
    defaultProps: {
      arrow: true,
      slots: { transition: Fade },
    },
    styleOverrides: {
      arrow: ({ theme }) => ({
        color: alpha(theme.palette.grey[700], 0.92),
        backdropFilter: "blur(3px)",
      }),
      tooltip: ({ theme }) => ({
        backgroundColor: alpha(theme.palette.grey[700], 0.92),
        backdropFilter: "blur(3px)",
        fontWeight: fontWeight.regular,
        fontSize: theme.typography.caption.fontSize,
        borderRadius: theme.shape.borderRadius,
        padding: theme.spacing(0.5, 1),
        boxShadow: theme.palette.elevation.float,
      }),
    },
  },
  MuiTypography: {
    defaultProps: {
      // Remap typography variants to be <div> elements to
      // avoid triggering react's validateDOMNesting error
      variantMapping: {
        h1: "div",
        h2: "div",
        h3: "div",
        h4: "div",
        h5: "div",
        h6: "div",
        subtitle1: "div",
        subtitle2: "div",
        body1: "div",
        body2: "div",
        inherit: "div",
      },
    },
  },
};
