// SPDX-License-Identifier: MPL-2.0

import {
  Autocomplete,
  Link,
  ListSubheader,
  Popper,
  PopperProps,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { ReactElement, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { makeStyles } from "tss-react/mui";

import Stack from "@lichtblick/suite-base/components/Stack";

import { formatContext, formatPrice, ModelInfo, recommendedModels } from "./models";

const CREDITS_URL = "https://openrouter.ai/settings/credits";

type Option = { group: string; model: ModelInfo };

const useStyles = makeStyles()((theme) => ({
  input: { minWidth: 0, flex: 1 },
  popper: { width: "min(440px, 90vw) !important" },
  row: { width: "100%", minWidth: 0 },
  name: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  meta: { color: theme.palette.text.secondary, whiteSpace: "nowrap" },
  free: { color: theme.palette.success.main, whiteSpace: "nowrap" },
  header: { lineHeight: 2.5 },
  group: { padding: 0 },
}));

/**
 * Pick from hundreds of OpenRouter models without wading through them: recent and recommended
 * models come first, everything else is one search away, each with its price.
 */
export function ModelPicker({
  models,
  value,
  recent,
  credit,
  onChange,
}: {
  models: ModelInfo[];
  value: ModelInfo;
  /** Recently used model ids, newest first */
  recent: string[];
  /** US$ left for paid models, undefined when unknown. Paid models are disabled at 0. */
  credit?: number;
  onChange: (model: ModelInfo) => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const { classes } = useStyles();

  const options = useMemo((): Option[] => {
    const byId = new Map(models.map((m) => [m.id, m]));
    const recentModels = recent.flatMap((id) => byId.get(id) ?? []);
    const recommended = recommendedModels(models);
    return [
      ...recentModels.map((model) => ({ group: t("groupRecent"), model })),
      ...recommended.map((model) => ({ group: t("groupRecommended"), model })),
      ...models
        .filter((m) => m.free)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((model) => ({ group: t("groupFree"), model })),
      ...models
        .filter((m) => !m.free)
        .sort((a, b) => a.inputPerM + a.outputPerM - (b.inputPerM + b.outputPerM))
        .map((model) => ({ group: t("groupPaid"), model })),
    ];
  }, [models, recent, t]);

  const canPay = credit == undefined || credit > 0;

  // A stable object: a new one each render would reset the search text on every keystroke.
  const selected = useMemo(() => ({ group: "", model: value }), [value]);

  return (
    <Autocomplete<Option, false, true>
      className={classes.input}
      size="small"
      disableClearable
      autoHighlight
      options={options}
      value={selected}
      groupBy={(option) => option.group}
      getOptionLabel={(option) => option.model.name}
      getOptionKey={(option) => `${option.group}/${option.model.id}`}
      getOptionDisabled={(option) => !option.model.free && !canPay}
      isOptionEqualToValue={(option, current) => option.model.id === current.model.id}
      filterOptions={(all, { inputValue }) => {
        const words = inputValue.toLowerCase().split(/\s+/).filter(Boolean);
        return all.filter(({ model }) => {
          const text = `${model.name} ${model.provider} ${model.id}`.toLowerCase();
          return words.every((word) => text.includes(word));
        });
      }}
      onChange={(_event, option) => {
        onChange(option.model);
      }}
      slots={{
        popper: (props: PopperProps) => (
          <Popper {...props} className={classes.popper} placement="bottom-start" />
        ),
      }}
      renderGroup={(params) => (
        <li key={params.key}>
          <ListSubheader className={classes.header}>
            {params.group}
            {params.group === t("groupPaid") && !canPay && (
              <>
                {" · "}
                {t("needsCredits")}{" "}
                <Link href={CREDITS_URL} target="_blank" rel="noopener">
                  {t("addCredits")}
                </Link>
              </>
            )}
          </ListSubheader>
          <ul className={classes.group}>{params.children}</ul>
        </li>
      )}
      renderOption={({ key, ...props }, { model }) => (
        <li key={key} {...props}>
          <Stack direction="row" alignItems="center" gap={1} className={classes.row}>
            <Stack flex="auto" className={classes.row}>
              <Typography variant="body2" className={classes.name}>
                {model.name}
              </Typography>
              <Typography variant="caption" className={classes.meta}>
                {model.provider} · {formatContext(model.contextLength)}
              </Typography>
            </Stack>
            <Tooltip title={model.free ? t("freeTooltip") : t("priceTooltip")}>
              <Typography variant="caption" className={model.free ? classes.free : classes.meta}>
                {model.free ? t("free") : formatPrice(model)}
              </Typography>
            </Tooltip>
          </Stack>
        </li>
      )}
      renderInput={(params) => (
        <TextField
          {...params}
          variant="standard"
          placeholder={t("searchModels")}
          aria-label={t("model")}
          slotProps={{
            ...params.slotProps,
            input: {
              ...params.slotProps.input,
              disableUnderline: true,
            },
          }}
        />
      )}
    />
  );
}
