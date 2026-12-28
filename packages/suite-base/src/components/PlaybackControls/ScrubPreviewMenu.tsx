// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import CheckIcon from "@mui/icons-material/Check";
import HideImageOutlinedIcon from "@mui/icons-material/HideImageOutlined";
import ImageIcon from "@mui/icons-material/Image";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import { Divider, ListItemIcon, ListItemText, ListSubheader, MenuItem } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { useContributeCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import HoverableIconButton from "@digitalis/suite-base/components/HoverableIconButton";
import { TopicName } from "@digitalis/suite-base/components/TopicName";

import { PREVIEW_TOPIC_OFF } from "./scrubPreview";
import { usePreviewTopic } from "./useScrubPreview";

/** Picks the image topic shown as a thumbnail when hovering the playback bar. */
export function ScrubPreviewMenu(): null | React.JSX.Element {
  const { t } = useTranslation("commandPalette");
  const { imageTopics, topic, setSetting } = usePreviewTopic();
  const [anchorEl, setAnchorEl] = useState<undefined | HTMLElement>(undefined);

  useContributeCommands(() =>
    imageTopics.length === 0
      ? []
      : [
          {
            id: "playback.preview",
            title: t("timelinePreview"),
            group: t("groupPlayback"),
            detail: topic,
            keywords: ["thumbnail", "image"],
            children: () =>
              [PREVIEW_TOPIC_OFF, ...imageTopics].map((value) => ({
                id: `playback.preview.${value}`,
                title: value === PREVIEW_TOPIC_OFF ? t("timelinePreviewOff") : value,
                run: () => {
                  void setSetting(value);
                },
              })),
          },
        ],
  );

  if (imageTopics.length === 0) {
    return null;
  }

  const choose = (value: string) => {
    void setSetting(value);
    setAnchorEl(undefined);
  };

  const item = ({
    label,
    value,
    checked,
  }: {
    label: React.ReactNode;
    value: string;
    checked: boolean;
  }) => (
    <MenuItem
      key={value}
      selected={checked}
      onClick={() => {
        choose(value);
      }}
    >
      {checked && (
        <ListItemIcon>
          <CheckIcon fontSize="small" />
        </ListItemIcon>
      )}
      <ListItemText
        inset={!checked}
        primary={label}
        slotProps={{ primary: { variant: "inherit" } }}
      />
    </MenuItem>
  );

  return (
    <>
      <HoverableIconButton
        size="small"
        title={topic ? `Timeline preview: ${topic}` : "Timeline preview: off"}
        color={topic ? "primary" : "inherit"}
        icon={
          topic ? (
            <ImageOutlinedIcon fontSize="small" />
          ) : (
            <HideImageOutlinedIcon fontSize="small" />
          )
        }
        activeIcon={
          topic ? <ImageIcon fontSize="small" /> : <HideImageOutlinedIcon fontSize="small" />
        }
        aria-haspopup="true"
        onClick={(event) => {
          setAnchorEl(event.currentTarget);
        }}
        data-testid="scrub-preview-button"
      />
      <Menu
        anchorEl={anchorEl}
        open={anchorEl != undefined}
        onClose={() => {
          setAnchorEl(undefined);
        }}
        slotProps={{ list: { dense: true } }}
        anchorOrigin={{ vertical: "top", horizontal: "right" }}
        transformOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <ListSubheader>Timeline preview</ListSubheader>
        {item({ label: "Off", value: PREVIEW_TOPIC_OFF, checked: topic == undefined })}
        <Divider />
        {imageTopics.map((name) =>
          item({ label: <TopicName name={name} />, value: name, checked: name === topic }),
        )}
      </Menu>
    </>
  );
}
