// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useMemo, useState } from "react";

import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";

import { defaultModel, listToolModels, ModelInfo } from "./models";
import { getSpendable } from "./openrouter";
import { KEY_SETTING, MODEL_SETTING, ZDR_SETTING } from "./settingKeys";

/**
 * OpenRouter's models and the one the agent answers with, shared by the chat and the settings so
 * both show the same choice.
 */
export function useAgentModel(): {
  /** Every tool model, also those the no data retention filter hides */
  allModels: ModelInfo[];
  /** The model questions go to: the saved one if it's usable, else the default */
  model: ModelInfo | undefined;
  /** The models offered now: only ones keeping no data while that filter is on */
  models: ModelInfo[];
  setModel: (id: string) => void;
  /** US$ left for paid models; undefined until known (or when OpenRouter doesn't say) */
  credit: number | undefined;
  checkCredit: () => void;
  /** Why the model list didn't load */
  modelsError: string | undefined;
  reloadModels: () => void;
} {
  const [apiKey] = useAppConfigurationValue<string>(KEY_SETTING);
  const [zdrOnly = false] = useAppConfigurationValue<boolean>(ZDR_SETTING);
  const [savedModel, setSavedModel] = useAppConfigurationValue<string>(MODEL_SETTING);

  const [allModels, setAllModels] = useState<ModelInfo[]>([]);
  const [modelsError, setModelsError] = useState<string | undefined>();
  const [modelLoads, setModelLoads] = useState(0);
  useEffect(() => {
    let current = true;
    listToolModels()
      .then((loaded) => {
        if (current) {
          setAllModels(loaded);
          setModelsError(undefined);
        }
      })
      .catch((err: unknown) => {
        if (current) {
          setModelsError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      current = false;
    };
  }, [modelLoads]);

  const [credit, setCredit] = useState<number | undefined>();
  const [creditChecks, setCreditChecks] = useState(0);
  useEffect(() => {
    if (apiKey == undefined) {
      setCredit(undefined);
      return;
    }
    let current = true;
    getSpendable(apiKey)
      .then((amount) => {
        if (current) {
          setCredit(amount);
        }
      })
      // Not knowing the balance blocks nothing: a paid question then fails with its own message.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [apiKey, creditChecks]);

  const models = useMemo(
    () => (zdrOnly ? allModels.filter((m) => m.zdr) : allModels),
    [allModels, zdrOnly],
  );
  const canPay = credit == undefined || credit > 0;
  // A saved paid model without credits would fail on the first question: start on a free one.
  const model =
    models.find((candidate) => candidate.id === savedModel && (candidate.free || canPay)) ??
    defaultModel(models);

  return {
    allModels,
    model,
    models,
    setModel: useCallback((id: string) => void setSavedModel(id), [setSavedModel]),
    credit,
    checkCredit: useCallback(() => {
      setCreditChecks((count) => count + 1);
    }, []),
    modelsError,
    reloadModels: useCallback(() => {
      setModelLoads((count) => count + 1);
    }, []),
  };
}
