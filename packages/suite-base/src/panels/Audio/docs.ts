// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { AUDIO_BUTTONS } from "./buttons";
import { AUDIO_SCHEMAS } from "./decode";
import { buildSettingsTree } from "./settings";
import { DEFAULT_CONFIG } from "./types";

// The demo's topic (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.microphone;

const docs: PanelDocs = {
  intro: "Plays an audio topic in sync with playback and draws its waveform.",
  schemas: AUDIO_SCHEMAS,
  buttons: Object.values(AUDIO_BUTTONS),
  settings: (config) =>
    buildSettingsTree(
      { ...DEFAULT_CONFIG, ...config },
      undefined,
      [],
      sharedI18nObject.getFixedT(null, "audio"),
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Listen along with playback",
      intro: "The first audio topic plays on its own.",
      steps: ["Set **Topic** to pick another audio topic.", "Start playback."],
    },
    {
      title: "Fix silent or garbled audio",
      intro: "Some messages lack format, rate, or channel fields.",
      steps: [
        "Set **Format** to the stream's encoding, e.g. **PCM 16-bit**.",
        "Set **Sample rate (Hz)** to the recording's rate, e.g. `16000`.",
        "Set **Channels** to `2` for stereo.",
      ],
    },
  ],
  sections: [
    {
      title: "Data",
      items: [
        ["Other topics", "Any message with data and format fields also works."],
        [
          "Formats",
          "PCM (s16, s32, f32, u8, μ-law, A-law), G.726, Opus, MP3, AAC, Vorbis, FLAC and WAV.",
        ],
        ["Enable audio", "Browsers block sound until you interact with the panel once."],
        ["Playback speed", "Audio keeps its pitch at any speed, so speech stays intelligible."],
      ],
    },
  ],
};

export default docs;
