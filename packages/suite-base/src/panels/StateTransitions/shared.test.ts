// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";

import {
  PathSample,
  PathSampleColumns,
  toPathSample,
} from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { MessagePathDataItem } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import {
  ImmutableDataset,
  StateTransitionPath,
} from "@digitalis/suite-base/panels/StateTransitions/types";
import { MessageEvent } from "@digitalis/suite-base/players/types";
import MessageEventBuilder from "@digitalis/suite-base/testing/builders/MessageEventBuilder";

import { datasetContainsArray, stateTransitionPathDisplayName, withoutPlaybackBar } from "./shared";

const sample = ({
  messageEvent,
  queriedData,
}: {
  messageEvent: MessageEvent;
  queriedData: MessagePathDataItem[];
}): PathSample => toPathSample(messageEvent, queriedData);

describe("stateTransitionPathDisplayName", () => {
  function buildStateTransitionPath(
    overrideProps: Partial<StateTransitionPath> = {},
  ): StateTransitionPath {
    return {
      timestampMethod: BasicBuilder.sample(["receiveTime", "headerStamp"]),
      value: BasicBuilder.string(),
      enabled: true,
      label: BasicBuilder.string(),
      ...overrideProps,
    };
  }

  it("should return the path label if it is defined", () => {
    const path: StateTransitionPath = buildStateTransitionPath();
    expect(stateTransitionPathDisplayName(path, 0)).toEqual(path.label);
  });

  it("should return the path value if label is empty", () => {
    const path: StateTransitionPath = buildStateTransitionPath({
      label: "",
    });
    expect(stateTransitionPathDisplayName(path, 0)).toEqual(path.value);
  });

  it("should return the path value if label is undefined", () => {
    const path: StateTransitionPath = buildStateTransitionPath({
      label: undefined,
    });
    expect(stateTransitionPathDisplayName(path, 0)).toEqual(path.value);
  });

  it("should return the fallback display name if neither label or value are empty", () => {
    const path: StateTransitionPath = buildStateTransitionPath({
      label: "",
      value: "",
    });
    expect(stateTransitionPathDisplayName(path, 0)).toEqual("Series 1");
    expect(stateTransitionPathDisplayName(path, 1)).toEqual("Series 2");
    expect(stateTransitionPathDisplayName(path, 42)).toEqual("Series 43");
  });
});

describe("datasetContainsArray", () => {
  const createMessageAndData = (queriedDataLength: number): PathSample =>
    sample({
      messageEvent: MessageEventBuilder.messageEvent(), // Mock the MessageEvent
      queriedData: new Array(queriedDataLength).fill({}), // Create an array of the specified length
    });

  it("should return false for an empty dataset", () => {
    const dataset: ImmutableDataset = [];
    expect(datasetContainsArray(dataset)).toBe(false);
  });

  it("should return false when all elements are undefined", () => {
    const dataset: ImmutableDataset = [undefined, undefined];
    expect(datasetContainsArray(dataset)).toBe(false);
  });

  it("should return false when the dataset contains mixed undefined and empty arrays", () => {
    const dataset: ImmutableDataset = [undefined, PathSampleColumns.from([])];
    expect(datasetContainsArray(dataset)).toBe(false);
  });

  it("should return false for a single PathSample[] element with queriedData of length 1", () => {
    const dataset: ImmutableDataset = [PathSampleColumns.from([createMessageAndData(1)])];
    expect(datasetContainsArray(dataset)).toBe(false);
  });

  it("should return true for a single PathSample[] element with queriedData of length greater than 1", () => {
    const dataset: ImmutableDataset = [PathSampleColumns.from([createMessageAndData(2)])];
    expect(datasetContainsArray(dataset)).toBe(true);
  });

  it("should return true for multiple PathSample[] elements with consistent queriedData lengths greater than 1", () => {
    const dataset: ImmutableDataset = [
      PathSampleColumns.from([createMessageAndData(2)]),
      PathSampleColumns.from([createMessageAndData(2)]),
    ];
    expect(datasetContainsArray(dataset)).toBe(true);
  });

  it("should return false for multiple PathSample[] elements with mixed queriedData lengths, including lengths less than or equal to 1", () => {
    const dataset: ImmutableDataset = [
      PathSampleColumns.from([createMessageAndData(2)]),
      PathSampleColumns.from([createMessageAndData(1)]),
    ];
    expect(datasetContainsArray(dataset)).toBe(false);
  });
});

describe("withoutPlaybackBar", () => {
  it("unpins every series, and leaves a config without one as it is", () => {
    const path = { value: "/a.mode", timestampMethod: "receiveTime" };
    expect(withoutPlaybackBar({ paths: [{ ...path, onPlaybackBar: true }, path] })).toEqual({
      paths: [path, path],
    });
    const config = { paths: [path] };
    expect(withoutPlaybackBar(config)).toBe(config);
    // A panel that was never configured
    expect(withoutPlaybackBar({})).toEqual({});
  });
});
