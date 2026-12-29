// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { annexBBoxSize, findNextStartCode, findNextStartCodeEnd } from "../utils";
import { H264 } from "./H264";

describe("H264", () => {
  it("findNextStartCode", () => {
    const NALU1 = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x02, 0x03]);

    expect(findNextStartCode(NALU1, 0)).toBe(0);
    expect(findNextStartCode(NALU1, 1)).toBe(1);
    expect(findNextStartCode(NALU1, 2)).toBe(6);
    expect(findNextStartCode(NALU1, 3)).toBe(6);
    expect(findNextStartCode(NALU1, 4)).toBe(6);
    expect(findNextStartCode(NALU1, 5)).toBe(6);
    expect(findNextStartCode(NALU1, 6)).toBe(6);
    expect(findNextStartCode(NALU1, 7)).toBe(6);

    const NALU2 = new Uint8Array([
      0x00, 0x01, 0x03, 0x0a, 0x00, 0x00, 0x01, 0x0b, 0x0c, 0x00, 0x00, 0x00, 0x01, 0x0d,
    ]);
    expect(findNextStartCode(NALU2, 0)).toBe(4);
    expect(findNextStartCode(NALU2, 1)).toBe(4);
    expect(findNextStartCode(NALU2, 2)).toBe(4);
    expect(findNextStartCode(NALU2, 3)).toBe(4);
    expect(findNextStartCode(NALU2, 4)).toBe(4);
    expect(findNextStartCode(NALU2, 5)).toBe(9);
    expect(findNextStartCode(NALU2, 6)).toBe(9);
    expect(findNextStartCode(NALU2, 7)).toBe(9);
    expect(findNextStartCode(NALU2, 8)).toBe(9);
    expect(findNextStartCode(NALU2, 9)).toBe(9);
    expect(findNextStartCode(NALU2, 10)).toBe(10);
    expect(findNextStartCode(NALU2, 11)).toBe(14);
    expect(findNextStartCode(NALU2, 12)).toBe(14);
    expect(findNextStartCode(NALU2, 13)).toBe(14);
    expect(findNextStartCode(NALU2, 14)).toBe(14);
    expect(findNextStartCode(NALU2, 15)).toBe(14);
  });

  it("findNextStartCode agrees with a byte-by-byte search for every short input", () => {
    const naiveSearch = (data: number[], start: number) => {
      for (let i = start; i < data.length - 3; i++) {
        const [a, b, c, d] = data.slice(i, i + 4);
        if (a === 0 && b === 0 && (c === 1 || (c === 0 && d === 1))) {
          return i;
        }
      }
      return data.length;
    };
    // Bytes 0, 1 and 2 stand for every case the search tells apart
    const mismatches: unknown[] = [];
    for (let length = 0; length <= 8; length++) {
      for (let n = 0; n < 3 ** length; n++) {
        const data = Array.from({ length }, (_v, i) => Math.floor(n / 3 ** i) % 3);
        for (let start = 0; start <= length + 1; start++) {
          if (findNextStartCode(new Uint8Array(data), start) !== naiveSearch(data, start)) {
            mismatches.push({ data, start });
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("findNextStartCodeEnd", () => {
    const NALU1 = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x02, 0x03]);

    expect(findNextStartCodeEnd(NALU1, 0)).toBe(0 + 4);
    expect(findNextStartCodeEnd(NALU1, 1)).toBe(1 + 3);
    expect(findNextStartCodeEnd(NALU1, 2)).toBe(6);
    expect(findNextStartCodeEnd(NALU1, 3)).toBe(6);
    expect(findNextStartCodeEnd(NALU1, 4)).toBe(6);
    expect(findNextStartCodeEnd(NALU1, 5)).toBe(6);
    expect(findNextStartCodeEnd(NALU1, 6)).toBe(6);
    expect(findNextStartCodeEnd(NALU1, 7)).toBe(6);

    const NALU2 = new Uint8Array([
      0x00, 0x01, 0x03, 0x0a, 0x00, 0x00, 0x01, 0x0b, 0x0c, 0x00, 0x00, 0x00, 0x01, 0x0d,
    ]);
    expect(findNextStartCodeEnd(NALU2, 0)).toBe(4 + 3);
    expect(findNextStartCodeEnd(NALU2, 1)).toBe(4 + 3);
    expect(findNextStartCodeEnd(NALU2, 2)).toBe(4 + 3);
    expect(findNextStartCodeEnd(NALU2, 3)).toBe(4 + 3);
    expect(findNextStartCodeEnd(NALU2, 4)).toBe(4 + 3);
    expect(findNextStartCodeEnd(NALU2, 5)).toBe(9 + 4);
    expect(findNextStartCodeEnd(NALU2, 6)).toBe(9 + 4);
    expect(findNextStartCodeEnd(NALU2, 7)).toBe(9 + 4);
    expect(findNextStartCodeEnd(NALU2, 8)).toBe(9 + 4);
    expect(findNextStartCodeEnd(NALU2, 9)).toBe(9 + 4);
    expect(findNextStartCodeEnd(NALU2, 10)).toBe(10 + 3);
    expect(findNextStartCodeEnd(NALU2, 11)).toBe(14);
    expect(findNextStartCodeEnd(NALU2, 12)).toBe(14);
    expect(findNextStartCodeEnd(NALU2, 13)).toBe(14);
    expect(findNextStartCodeEnd(NALU2, 14)).toBe(14);
    expect(findNextStartCodeEnd(NALU2, 15)).toBe(14);
  });

  it("GetFirstNALUOfType", () => {
    const INPUT = new Uint8Array([
      0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x0a, 0xf8, 0x41, 0xa2, 0x00, 0x00, 0x00, 0x01,
      0xff,
    ]);

    const nalu = H264.GetFirstNALUOfType(INPUT, 7); // SPS
    expect(nalu).not.toBeUndefined();
    expect(nalu!.byteLength).toBe(7);
    expect(nalu![0]).toBe(0x67);
  });

  it("GetFirstNALUOfType with boxSize of AnnexB undefined", () => {
    const INPUT = new Uint8Array([0x00]);

    const nalu = H264.GetFirstNALUOfType(INPUT, 7); // SPS
    expect(nalu).toBeUndefined();
  });

  it("ParseDecoderConfig", () => {
    const NALU = new Uint8Array([
      0x00, 0x00, 0x01, 0x67, 0x64, 0x0, 0x1e, 0xac, 0xb2, 0x1, 0x40, 0x5f, 0xf2, 0xe0, 0x2d, 0x40,
      0x40, 0x40, 0x50, 0x0, 0x0, 0x3, 0x0, 0x10, 0x0, 0x0, 0x3, 0x3, 0x20, 0xf1, 0x62, 0xe4, 0x80,
    ]);
    const decoderConfig = H264.ParseDecoderConfig(NALU);
    expect(decoderConfig).toEqual({
      codec: "avc1.64001E",
      codedWidth: 640,
      codedHeight: 368,
    });
  });

  describe("ParseDecoderConfig with a sample aspect ratio", () => {
    /** SPS of a 1440x1080 video, coded as 1440x1088 with 8 cropped rows */
    function spsWithSampleAspectRatio(
      sarWidth: number,
      sarHeight: number,
      { interlaced = false } = {},
    ): Uint8Array {
      const ue = (value: number) => {
        const bits = (value + 1).toString(2);
        return "0".repeat(bits.length - 1) + bits;
      };
      const u = (value: number, width: number) => value.toString(2).padStart(width, "0");
      const bits = [
        u(0x67, 8), // NAL header
        u(66, 8), // profile_idc
        u(0, 8), // constraint flags
        u(40, 8), // level_idc
        ue(0), // seq_parameter_set_id
        ue(0), // log2_max_frame_num_minus4
        ue(2), // pic_order_cnt_type
        ue(1), // max_num_ref_frames
        "0", // gaps_in_frame_num_value_allowed_flag
        ue(1440 / 16 - 1), // pic_width_in_mbs_minus1
        ue(1088 / (interlaced ? 32 : 16) - 1), // pic_height_in_map_units_minus1
        interlaced ? "00" : "1", // frame_mbs_only_flag, mb_adaptive_frame_field_flag
        "1", // direct_8x8_inference_flag
        "1", // frame_cropping_flag
        ue(0), // left
        ue(0), // right
        ue(0), // top
        ue(interlaced ? 2 : 4), // bottom, in units of 2 rows (of a field if interlaced)
        "1", // vui_parameters_present_flag
        "1", // aspect_ratio_info_present_flag
        u(255, 8), // aspect_ratio_idc: Extended_SAR
        u(sarWidth, 16),
        u(sarHeight, 16),
        "00000", // no overscan, video signal, chroma location, timing or HRD info
        "1", // stop bit
      ].join("");
      const bytes = bits.match(/.{1,8}/g)!.map((byte) => parseInt(byte.padEnd(8, "0"), 2));
      return new Uint8Array([0, 0, 0, 1, ...bytes]);
    }

    it("keeps the display width above 0 for extremely narrow pixels", () => {
      const config = H264.ParseDecoderConfig(spsWithSampleAspectRatio(1, 65535));
      expect(config).toMatchObject({ displayAspectWidth: 1, displayAspectHeight: 1080 });
    });

    it.each([false, true])(
      "bases the display size on the visible picture, without the padding rows (interlaced: %s)",
      (interlaced) => {
        expect(H264.ParseDecoderConfig(spsWithSampleAspectRatio(4, 3, { interlaced }))).toEqual({
          codec: "avc1.420028",
          codedWidth: 1440,
          codedHeight: 1088,
          displayAspectWidth: 1920,
          displayAspectHeight: 1080,
        });
      },
    );

    it.each([
      [1, 1],
      [4, 0],
    ])("sets no display size for %i:%i", (sarWidth, sarHeight) => {
      const config = H264.ParseDecoderConfig(spsWithSampleAspectRatio(sarWidth, sarHeight));
      expect(config).toEqual({ codec: "avc1.420028", codedWidth: 1440, codedHeight: 1088 });
    });
  });

  it("ParseDecoderConfig with spsData undefined", () => {
    const NALU = new Uint8Array([0x00]);
    const decoderConfig = H264.ParseDecoderConfig(NALU);
    expect(decoderConfig).toBeUndefined();
  });

  it("ParseDecoderConfig with nal_unit_type not being SPS", () => {
    const NALU = new Uint8Array([
      0x00, 0x00, 0x01, 0x67, 0x64, 0x0, 0x1e, 0xac, 0xb2, 0x1, 0x40, 0x5f, 0xf2, 0xe0, 0x2d, 0x40,
      0x40, 0x40, 0x50, 0x0, 0x0, 0x3, 0x0, 0x10, 0x0, 0x0, 0x3, 0x3, 0x20, 0xf1, 0x62, 0xe4, 0x80,
    ]);
    NALU[0] = 0x67; // Change the nal_unit_type to something other than SPS
    const decoderConfig = H264.ParseDecoderConfig(NALU);
    expect(decoderConfig).toBeUndefined();
  });

  it("IsAnnexB", () => {
    const annexBData = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67]);
    const nonAnnexBData = new Uint8Array([0x01, 0x67, 0x42, 0x00]);

    expect(H264.IsAnnexB(annexBData)).toBe(true);
    expect(H264.IsAnnexB(nonAnnexBData)).toBe(false);
  });

  it("AnnexBBoxSize", () => {
    const annexB3Bytes = new Uint8Array([0x00, 0x00, 0x01, 0x67]);
    const annexB4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67]);
    const invalidData = new Uint8Array([0x01, 0x67, 0x42]);

    expect(annexBBoxSize(annexB3Bytes)).toBe(3);
    expect(annexBBoxSize(annexB4Bytes)).toBe(4);
    expect(annexBBoxSize(invalidData)).toBeUndefined();
  });

  it("IsKeyframe", () => {
    const keyframeData = new Uint8Array([
      0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21, 0x00, 0x00, 0x00, 0x01, 0x41,
    ]); // IDR NALU
    const nonKeyframeData = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x61, 0x88, 0x84, 0x21]); // Non-IDR NALU

    expect(H264.IsKeyframe(keyframeData)).toBe(true);
    expect(H264.IsKeyframe(nonKeyframeData)).toBe(false);
  });

  it("IsKeyframe, but box size of annexB is undefined", () => {
    const keyframeData = new Uint8Array([0x00]); // data length < 5

    expect(H264.IsKeyframe(keyframeData)).toBe(false);
  });
});
