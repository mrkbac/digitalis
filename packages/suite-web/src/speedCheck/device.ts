// SPDX-License-Identifier: MPL-2.0

type BatteryNavigator = Navigator & {
  getBattery?: () => Promise<{ charging: boolean; level: number }>;
};
type HintsNavigator = Navigator & {
  deviceMemory?: number;
  userAgentData?: {
    getHighEntropyValues: (hints: string[]) => Promise<Record<string, unknown>>;
  };
};

export type DeviceInfo = Record<string, unknown>;

/** What the numbers depend on: browser, screen, processor and graphics card. */
export async function readDevice(): Promise<DeviceInfo> {
  const nav = navigator as BatteryNavigator & HintsNavigator;
  const adapter = await (navigator.gpu as GPU | undefined)?.requestAdapter();
  const battery = await nav.getBattery?.();
  const hints = await nav.userAgentData?.getHighEntropyValues([
    "model",
    "platform",
    "platformVersion",
    "fullVersionList",
  ]);
  const hevc =
    typeof VideoDecoder !== "undefined"
      ? await VideoDecoder.isConfigSupported({ codec: "hev1.1.6.L153.B0" }).then(
          (result) => result.supported,
          () => false,
        )
      : undefined;
  return {
    userAgent: navigator.userAgent,
    model: hints?.model,
    platform: hints?.platform,
    platformVersion: hints?.platformVersion,
    cores: navigator.hardwareConcurrency,
    memoryGB: nav.deviceMemory,
    windowSize: `${window.innerWidth}x${window.innerHeight}`,
    pixelRatio: window.devicePixelRatio,
    gpu: adapter
      ? [adapter.info.vendor, adapter.info.architecture, adapter.info.description].join(" ").trim()
      : "none",
    hevc,
    battery: battery && {
      isCharging: battery.charging,
      percent: Math.round(battery.level * 100),
    },
  };
}
