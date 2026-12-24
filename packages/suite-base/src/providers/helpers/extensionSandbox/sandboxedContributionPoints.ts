// SPDX-License-Identifier: MPL-2.0

/**
 * Runs an extension in frames with an opaque origin instead of in the app's page. Every open panel
 * gets a frame of its own (sandboxedPanel.ts). What the app calls, such as message converters, runs
 * in one hidden frame per extension (ExtensionRuntime.ts). The frame side is frameRuntime.js.
 */

import * as _ from "lodash-es";

import { CameraModelsMap } from "@digitalis/den/image/types";
import Logger from "@digitalis/log";
import type { CameraInfo, ExtensionPanelRegistration, ICameraModel } from "@digitalis/suite";
import type { ExtensionPanelContext } from "@digitalis/suite-base/components/PanelExtensionAdapter/types";
import type { ExtensionSettings } from "@digitalis/suite-base/components/PanelSettings/types";
import type { ContributionPoints } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import type { InstalledTopicConverter } from "@digitalis/suite-base/players/UserScriptPlayer/topicConverters";
import type { ExtensionInfo, InstalledDataLoader } from "@digitalis/suite-base/types/Extensions";
import type { InstalledMessageConverter } from "@digitalis/suite-base/types/messageConverters";

import { ExtensionRuntime } from "./ExtensionRuntime";
import type { Registrations } from "./extensionFrame";
import { createSampledCameraModel } from "./sampledCameraModel";
import { initSandboxedPanel } from "./sandboxedPanel";

const log = Logger.getLogger(__filename);

/** For the function of a contribution that the app must reach through its `sandbox` instead */
function runsInSandbox(): never {
  throw new Error("This function runs in the extension's sandbox");
}

export type SandboxOptions = {
  /** Settings nodes of converters changed and the settings sidebar should read them again. */
  onSettingsChanged: () => void;
};

const MAX_CAMERA_MODELS = 64;

function createCameraModels(
  extension: ExtensionInfo,
  runtime: ExtensionRuntime,
  names: readonly string[],
): CameraModelsMap {
  return new Map(
    names.map((name) => {
      // By calibration, oldest first
      const models = new Map<string, ICameraModel | Error>();
      const pending = new Map<string, Promise<void>>();
      /** Calibrations asked for together, which must all be there when the frame is rendered */
      const needed = new Set<string>();
      let isCollecting = false;
      const keyOf = ({ width, height, D, K, P, R, ...info }: CameraInfo) => {
        const { binning_x, binning_y, roi } = info;
        const numbers = [D, K, P, R].map((values) => Array.from(values));
        return JSON.stringify([width, height, binning_x, binning_y, roi, numbers]) ?? "";
      };
      const prepare = (cameraInfo: CameraInfo): Promise<void> | undefined => {
        const key = keyOf(cameraInfo);
        if (!isCollecting) {
          isCollecting = true;
          queueMicrotask(() => {
            isCollecting = false;
          });
          // Unless another panel still waits for the ones it asked for
          if (pending.size === 0) {
            needed.clear();
          }
        }
        needed.add(key);
        const existing = pending.get(key);
        if (existing || models.has(key)) {
          return existing;
        }
        const preparation = runtime
          .cameraModel(name, cameraInfo)
          .then(createSampledCameraModel)
          .catch((error: unknown) => error as Error)
          .then((model) => {
            models.set(key, model);
            for (const oldest of models.keys()) {
              if (models.size <= MAX_CAMERA_MODELS) {
                break;
              }
              if (!needed.has(oldest)) {
                models.delete(oldest);
              }
            }
            pending.delete(key);
          });
        pending.set(key, preparation);
        return preparation;
      };
      const modelBuilder = (cameraInfo: CameraInfo): ICameraModel => {
        const model = models.get(keyOf(cameraInfo));
        if (!model) {
          void prepare(cameraInfo);
          throw new Error(`Camera model "${name}" is loading`);
        }
        if (model instanceof Error) {
          throw model;
        }
        return model;
      };
      return [
        name,
        {
          extensionId: extension.id,
          extensionNamespace: extension.namespace,
          modelBuilder,
          prepare,
          sandbox: runtime.id,
        },
      ];
    }),
  );
}

function createDataLoaders(
  extension: ExtensionInfo,
  loaders: Registrations["loaders"],
): InstalledDataLoader[] {
  // The loader itself is WASM, which already runs in a worker with only the imports we give it
  return loaders.flatMap(({ args, wasm }) => {
    if ((args.type as string) !== "file") {
      log.warn(`Extension ${extension.qualifiedName}: unsupported data loader type ${args.type}`);
      return [];
    }
    const wasmUrl = wasm
      ? // Never revoked: the loader may be used until the app closes
        // eslint-disable-next-line @digitalis/no-object-url
        URL.createObjectURL(new Blob([wasm], { type: "application/wasm" }))
      : args.wasmUrl;
    return [
      {
        extensionId: extension.id,
        extensionName: extension.displayName || extension.qualifiedName,
        extensionNamespace: extension.namespace,
        args: { ...args, wasmUrl },
      },
    ];
  });
}

export async function buildSandboxedContributionPoints(
  extension: ExtensionInfo,
  source: string,
  { onSettingsChanged }: SandboxOptions,
): Promise<{ contributionPoints: ContributionPoints; error: Error | undefined }> {
  const runtime = await ExtensionRuntime.create(extension.id, source);
  const { panels, converters, aliases, topicConverters, cameraModels, loaders } =
    runtime.registrations;
  const origin = { extensionId: extension.id, extensionNamespace: extension.namespace };

  const panelSettings: ExtensionSettings = {};
  const messageConverters = converters.map((args, index): InstalledMessageConverter => {
    const settings = _.mapValues(args.panelSettings, ({ defaultConfig }, panel) => ({
      defaultConfig,
      settings: (config: unknown) => runtime.settingsNode(index, panel, config, onSettingsChanged),
      handler: runsInSandbox,
      handleRemotely: async (
        action: Parameters<ExtensionRuntime["settingsAction"]>[2],
        config: unknown,
      ) => await runtime.settingsAction(index, panel, action, config),
    }));
    _.merge(
      panelSettings,
      _.mapValues(settings, (value) => ({ [args.fromSchemaName]: value })),
    );
    return {
      ...args,
      ...origin,
      panelSettings: settings,
      converter: runsInSandbox,
      sandbox: runtime.id,
      convertRemotely: async (event, variables) => await runtime.convert(index, event, variables),
    };
  });

  const contributionPoints: ContributionPoints = {
    panels: Object.fromEntries(
      panels.map((name) => {
        const registration: ExtensionPanelRegistration = {
          name,
          // PanelExtensionAdapter's context also provides the Foxglove-only members
          initPanel: (context) =>
            initSandboxedPanel(extension.id, source, name, context as ExtensionPanelContext),
        };
        return [
          `${extension.qualifiedName}.${name}`,
          { ...origin, extensionName: extension.qualifiedName, registration },
        ];
      }),
    ),
    messageConverters,
    topicAliasFunctions: Array.from({ length: aliases }, (_unused, index) => ({
      ...origin,
      aliasFunction: runsInSandbox,
      sandbox: runtime.id,
      resolveRemotely: async (args) => await runtime.aliases(index, args),
    })),
    topicConverters: topicConverters.map(
      (args, index): InstalledTopicConverter => ({
        ...origin,
        converter: { ...args, create: runsInSandbox } as InstalledTopicConverter["converter"],
        sandbox: runtime.id,
        createRemotely: () => runtime.createTopicConverter(index),
      }),
    ),
    panelSettings,
    cameraModels: createCameraModels(extension, runtime, cameraModels),
    dataLoaders: createDataLoaders(extension, loaders),
  };
  // Panels run in frames of their own
  if (converters.length + aliases + topicConverters.length + cameraModels.length === 0) {
    runtime.dispose();
  }
  return { contributionPoints, error: runtime.activationError };
}
