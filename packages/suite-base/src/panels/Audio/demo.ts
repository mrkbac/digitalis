// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";
import type { RawAudio } from "@foxglove/schemas";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { DEMO_TOPIC } from "./docs";

const SAMPLE_RATE = 16000;
const STAMP = fromSec(0);

/** Three rising beeps with pauses between them, 2 s in all. */
function beeps(): Uint8Array {
  const samples = new Int16Array(SAMPLE_RATE * 2);
  samples.forEach((_, i) => {
    const sec = i / SAMPLE_RATE;
    const beep = Math.floor(sec / 0.6);
    const inBeep = sec - beep * 0.6;
    if (beep > 2 || inBeep > 0.4) {
      return;
    }
    const fade = Math.min(1, inBeep / 0.02, (0.4 - inBeep) / 0.02);
    samples[i] = Math.round(Math.sin(2 * Math.PI * (440 + beep * 220) * sec) * 9000 * fade);
  });
  return new Uint8Array(samples.buffer);
}

const audio: MessageEvent<RawAudio> = {
  topic: DEMO_TOPIC,
  schemaName: "foxglove.RawAudio",
  receiveTime: STAMP,
  sizeInBytes: 0,
  message: {
    timestamp: STAMP,
    data: beeps(),
    format: "pcm-s16",
    sample_rate: SAMPLE_RATE,
    number_of_channels: 1,
  },
};

const demo: PanelDemo = {
  caption:
    "Sample data: one message with three beeps. Nothing plays here, so the waveform stays empty and the panel silent.",
  fixture: {
    topics: [{ name: DEMO_TOPIC, schemaName: "foxglove.RawAudio" }],
    frame: { [DEMO_TOPIC]: [audio] },
    activeData: { startTime: STAMP, endTime: fromSec(2), currentTime: STAMP, isPlaying: false },
  },
  config: {},
};
export default demo;
