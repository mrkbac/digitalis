// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { Fragment, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { TopicName } from "@digitalis/suite-base/components/TopicName";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks/useAppTimeFormat";
import { Paper, Popper, Typography } from "@digitalis/suite-base/ui";

import classes from "./TopicPeekCard.module.css";
import { messageToPeekFields } from "./peekFields";
import { usePanelNamesByTopic } from "./usePanelNamesByTopic";
import { usePeekedMessage } from "./usePeekedMessage";

/** Width of the picture, as in the CSS */
const PICTURE_WIDTH = 340;
const MAX_FIELDS = 14;
const MAX_FIELDS_WITH_PICTURE = 6;

/** A topic's current message beside its row: its picture and its first values. */
export function TopicPeekCard({
  topicName,
  anchorEl,
  isTouch,
  onClose,
}: {
  topicName: string;
  anchorEl: HTMLElement;
  isTouch: boolean;
  onClose: () => void;
}): React.JSX.Element | undefined {
  const { t } = useTranslation("topicList");
  const { formatTime } = useAppTimeFormat();
  const schemaName = useMessagePipeline(
    (ctx) => ctx.sortedTopics.find(({ name }) => name === topicName)?.schemaName,
  );
  const peeked = usePeekedMessage(topicName, PICTURE_WIDTH);
  const panelNames = usePanelNamesByTopic().get(topicName);
  const message = peeked?.event?.message;
  const picture = peeked?.picture;
  const { fields, moreCount } = useMemo(
    () =>
      messageToPeekFields(message, {
        limit: picture ? MAX_FIELDS_WITH_PICTURE : MAX_FIELDS,
        formatTime,
      }),
    [formatTime, message, picture],
  );

  if (!peeked) {
    return undefined;
  }
  return (
    <Popper
      open
      anchorEl={anchorEl}
      onClose={onClose}
      placement={isTouch ? "bottom-start" : "right-start"}
      // With a mouse it only shows: what lies below it can be used right away
      className={cx(!isTouch && classes.clickThrough)}
    >
      <Paper elevation={8} className={classes.card} data-testid="topic-peek" onClick={onClose}>
        <div>
          <Typography variant="body2" className={classes.topic}>
            <TopicName name={topicName} />
          </Typography>
          <Typography variant="caption" component="div" noWrap color="textSecondary">
            {schemaName}
          </Typography>
        </div>
        {panelNames != undefined && (
          <Typography variant="caption" color="textSecondary">
            {t("readBy", { panels: panelNames })}
          </Typography>
        )}
        {picture && <Picture bitmap={picture} />}
        {message == undefined ? (
          <Typography variant="body2" color="textSecondary">
            {t(peeked.isLoading ? "waitingForData" : "noMessageYet")}
          </Typography>
        ) : (
          <div className={classes.fields}>
            {fields.map(({ path, label, value }) => (
              <Fragment key={path}>
                <span className={classes.label}>{label}</span>
                <span className={classes.value}>{value}</span>
              </Fragment>
            ))}
          </div>
        )}
        {moreCount > 0 && (
          <Typography variant="caption" color="textSecondary">
            {t("moreValues", { count: moreCount })}
          </Typography>
        )}
      </Paper>
    </Popper>
  );
}

function Picture({ bitmap }: { bitmap: ImageBitmap }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    canvasRef.current?.getContext("2d")?.drawImage(bitmap, 0, 0);
    return () => {
      bitmap.close();
    };
  }, [bitmap]);
  return (
    <canvas
      ref={canvasRef}
      className={classes.picture}
      width={bitmap.width}
      height={bitmap.height}
    />
  );
}
