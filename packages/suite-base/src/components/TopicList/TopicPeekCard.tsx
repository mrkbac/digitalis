// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { SyntheticEvent, useEffect, useState } from "react";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { OneOffPanel } from "@digitalis/suite-base/components/OneOffPanel/OneOffPanel";
import {
  oneOffPanelId,
  useOneOffPanels,
} from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";
import { PanelInfo, usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { queuePanelDrop } from "@digitalis/suite-base/services/messagePathDragging/panelDropRegistry";
import { Paper, Popper } from "@digitalis/suite-base/ui";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

import classes from "./TopicPeekCard.module.css";
import {
  getDefaultPanelType,
  getOpenInPanels,
  loadOpenInSchemas,
} from "./useOpenMessagePathsInPanel";

const WIDTH = 480;
/** Names the topic in the card. In the layout, the panel keeps its usual title. */
const CARD_CONFIG_KEYS = [PANEL_TITLE_CONFIG_KEY];
/** Not the config of the app bar's quick panel of that type */
const configKeyOf = (type: string) => `${type}!peek`;

/** A topic beside its row, in the panel that a double-click opens it in. */
export function TopicPeekCard({
  topicName,
  anchorEl,
  isTouch,
  onClose,
  onPointerEvent,
}: {
  topicName: string;
  anchorEl: HTMLElement;
  isTouch: boolean;
  onClose: () => void;
  /** Of the card, and of the menus and dialogs its panel opens elsewhere in the document */
  onPointerEvent: (event: SyntheticEvent) => void;
}): React.JSX.Element | undefined {
  const panelCatalog = usePanelCatalog();
  const schemaName = useMessagePipeline(
    (ctx) => ctx.sortedTopics.find(({ name }) => name === topicName)?.schemaName,
  );
  const [info, setInfo] = useState<PanelInfo>();

  useEffect(() => {
    let isClosed = false;
    let configKey: string | undefined;
    const panels = panelCatalog.getPanels();
    const path = {
      path: topicName,
      topicName,
      rootSchemaName: schemaName,
      isTopic: true,
      isLeaf: false,
    };
    void loadOpenInSchemas(panels).then((schemas) => {
      if (isClosed) {
        return;
      }
      const type = getDefaultPanelType(getOpenInPanels(panels, schemas, [path]));
      const next = panelCatalog.getPanelByType(type);
      const config =
        type === "RawMessages"
          ? { topicPath: topicName, expansion: "all" }
          : { [PANEL_TITLE_CONFIG_KEY]: topicName, ...next?.openIn?.config?.([topicName]) };
      const key = (configKey = configKeyOf(type));
      useOneOffPanels.setState(({ configs }) => ({ configs: { ...configs, [key]: config } }));
      if (type !== "RawMessages" && !next?.openIn?.config) {
        queuePanelDrop(oneOffPanelId(key), [path]);
      }
      setInfo(next);
    });
    return () => {
      isClosed = true;
      const key = configKey;
      if (key != undefined) {
        useOneOffPanels.setState(({ configs }) => ({ configs: _.omit(configs, key) }));
      }
    };
  }, [panelCatalog, schemaName, topicName]);

  return (
    <Popper
      open
      anchorEl={anchorEl}
      onClose={onClose}
      placement={isTouch ? "bottom-start" : "right-start"}
    >
      <Paper
        elevation={8}
        className={classes.card}
        data-testid="topic-peek"
        onPointerOver={onPointerEvent}
        onPointerDown={onPointerEvent}
      >
        {info && (
          <OneOffPanel
            info={info}
            configKey={configKeyOf(info.type)}
            width={WIDTH}
            unpinnedConfigKeys={CARD_CONFIG_KEYS}
            onClose={onClose}
          />
        )}
      </Paper>
    </Popper>
  );
}
