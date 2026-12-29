// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Popover } from "@digitalis/suite-base/components/BackClosable";
import {
  Button,
  Checkbox,
  FormControlLabel,
  PopoverPosition,
  Typography,
} from "@digitalis/suite-base/ui";

import classes from "./TopicFilesPopover.module.css";
import { TopicFile, useChooseTopicFiles } from "./topicFiles";

/** Chooses which of the opened files a topic is read from */
export function TopicFilesPopover({
  topic,
  files,
  anchorPosition,
  onClose,
}: {
  topic: string;
  files: readonly TopicFile[];
  anchorPosition: PopoverPosition;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("topicList");
  const chooseTopicFiles = useChooseTopicFiles();
  const [initial] = useState(
    () => new Set(files.filter((file) => file.isShown).map((file) => file.index)),
  );
  const [shown, setShown] = useState<ReadonlySet<number>>(initial);

  return (
    <Popover
      open
      onClose={onClose}
      anchorReference="anchorPosition"
      anchorPosition={anchorPosition}
      slotProps={{ paper: { role: "dialog", "aria-label": t("filesOfTopic") } }}
    >
      <div className={classes.root}>
        <Typography variant="caption" color="textSecondary">
          {shown.size === 0 ? t("filesNeedOne") : t("filesHint")}
        </Typography>
        <div className={classes.files}>
          {files.map((file) => (
            <FormControlLabel
              key={file.index}
              control={<Checkbox size="small" />}
              checked={shown.has(file.index)}
              onChange={(_event, checked) => {
                const next = new Set(shown);
                if (checked) {
                  next.add(file.index);
                } else {
                  next.delete(file.index);
                }
                setShown(next);
              }}
              label={
                <>
                  <span className={classes.name}>{file.name}</span>
                  {file.appliesFromStart && (
                    <Typography variant="caption" color="textSecondary" component="div">
                      {t("fileAppliesFromStart")}
                    </Typography>
                  )}
                </>
              }
            />
          ))}
        </div>
        <div className={classes.actions}>
          <Button size="small" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            size="small"
            variant="contained"
            disabled={shown.size === 0 || _.isEqual(shown, initial)}
            onClick={() => {
              onClose();
              chooseTopicFiles(topic, shown);
            }}
          >
            {t("applyFiles")}
          </Button>
        </div>
      </div>
    </Popover>
  );
}
