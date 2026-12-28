// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useDataSourceInfo } from "@digitalis/suite-base/PanelAPI";
import { Menu } from "@digitalis/suite-base/components/BackClosable";
import { Command } from "@digitalis/suite-base/components/CommandPalette/commands";
import {
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectIsLive } from "@digitalis/suite-base/components/PlayerStatus/usePlayerStatus";
import { useCurrentLayoutActions } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import useCallbackWithToast from "@digitalis/suite-base/hooks/useCallbackWithToast";
import {
  canFollowRecordings,
  defaultLayout,
  isUntouchedDefault,
} from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { ListItemText, MenuItem } from "@digitalis/suite-base/ui";
import {
  LAYOUT_TEMPLATES,
  LayoutTemplate,
  LayoutTemplateResult,
  OVERVIEW_TEMPLATE,
  templateTopics,
} from "@digitalis/suite-base/util/layoutTemplates";

const MAX_LISTED_TOPICS = 3;

type TemplatePreview = { template: LayoutTemplate; result: LayoutTemplateResult };

/** One line saying which topics a template would use. */
function topicSummary({ topics }: LayoutTemplateResult, t: TFunction<"layoutTemplates">): string {
  if (topics.length === 0) {
    return t("noMatchingTopics");
  }
  const listed = topics.slice(0, MAX_LISTED_TOPICS).join(", ");
  return t("topics", {
    count: topics.length,
    topics: topics.length > MAX_LISTED_TOPICS ? `${listed}, …` : listed,
  });
}

/** Creates and selects a layout with what a template made. */
export function useCreateFromTemplate(): (preview: TemplatePreview) => Promise<void> {
  const { t } = useTranslation("layoutTemplates");
  const layoutManager = useLayoutManager();
  const { setSelectedLayoutId } = useCurrentLayoutActions();
  return useCallbackWithToast(
    async ({ template, result }: TemplatePreview) => {
      const layout = await layoutManager.saveNewLayout({
        name: t(template.id),
        data: result.data,
        permission: "CREATOR_WRITE",
      });
      setSelectedLayoutId(layout.id);
    },
    [layoutManager, setSelectedLayoutId, t],
  );
}

/**
 * Switches to a layout that shows an overview of whatever is open (see `useAutomaticLayout`), so
 * the next recording needs no other one. `result` is for an app whose default layout doesn't.
 */
export function useShowOverview(): (result: LayoutTemplateResult) => Promise<void> {
  const { t } = useTranslation("layoutTemplates");
  const layoutManager = useLayoutManager();
  const { setSelectedLayoutId } = useCurrentLayoutActions();
  const createFromTemplate = useCreateFromTemplate();
  return useCallbackWithToast(
    async (result: LayoutTemplateResult) => {
      if (!canFollowRecordings) {
        await createFromTemplate({ template: OVERVIEW_TEMPLATE, result });
        return;
      }
      const layouts = await layoutManager.getLayouts();
      let layout = layouts.find(isUntouchedDefault);
      if (!layout) {
        // The account's sync takes an untouched default for the layout of the same name
        const names = new Set(layouts.map(({ name }) => name));
        let name = t("overview");
        for (let count = 2; names.has(name); count++) {
          name = `${t("overview")} ${count}`;
        }
        layout = await layoutManager.saveNewLayout({
          name,
          data: defaultLayout,
          permission: "CREATOR_WRITE",
        });
      }
      setSelectedLayoutId(layout.id);
    },
    [createFromTemplate, layoutManager, setSelectedLayoutId, t],
  );
}

/** Builds every template for the current data source and creates + selects a layout from one. */
function useLayoutTemplates(): {
  previews: TemplatePreview[];
  create: (preview: TemplatePreview) => Promise<void>;
} {
  const { topics, datatypes } = useDataSourceInfo();
  const getPipeline = useMessagePipelineGetter();
  const isLive = useMessagePipeline(selectIsLive);
  const create = useCreateFromTemplate();

  const previews = useMemo(() => {
    const known = topics.length > 0 ? templateTopics(getPipeline()) : [];
    return LAYOUT_TEMPLATES.map((template) => ({
      template,
      result: template.build(known, datatypes, { isLive }),
    }));
  }, [topics, datatypes, getPipeline, isLive]);

  return { previews, create };
}

/** "New layout from template: …" commands for the command palette. */
export function useLayoutTemplateCommands(): Command[] {
  const { t } = useTranslation("layoutTemplates");
  const { t: tPalette } = useTranslation("commandPalette");
  const { previews, create } = useLayoutTemplates();
  return useMemo(
    () =>
      previews.map(
        (preview): Command => ({
          id: `layout.template.${preview.template.id}`,
          title: t("fromTemplateCommand", { name: t(preview.template.id) }),
          group: tPalette("groupLayout"),
          detail: topicSummary(preview.result, t),
          keywords: ["create", "starter"],
          run: async () => {
            await create(preview);
          },
        }),
      ),
    [create, previews, t, tPalette],
  );
}

/** Menu of layout templates, each with the topics it would use. */
export function LayoutTemplateMenu({
  anchorEl,
  onClose,
}: {
  anchorEl: HTMLElement;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation("layoutTemplates");
  const { previews, create } = useLayoutTemplates();
  return (
    <Menu open anchorEl={anchorEl} onClose={onClose}>
      {previews.map((preview) => (
        <MenuItem
          key={preview.template.id}
          onClick={() => {
            onClose();
            void create(preview);
          }}
        >
          <ListItemText
            primary={t(preview.template.id)}
            secondary={topicSummary(preview.result, t)}
          />
        </MenuItem>
      ))}
    </Menu>
  );
}
