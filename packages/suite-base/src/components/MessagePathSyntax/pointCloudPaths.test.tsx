/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { parseMessagePath } from "@digitalis/message-path";
import { MessageEvent } from "@digitalis/suite-base/players/types";

import { PointFilterInput } from "./PointFilterInput";
import {
  fillInGlobalVariablesInPath,
  getMessagePathDataItems,
} from "./useCachedGetMessagePathDataItems";
import { usePointFields } from "./usePointFields";

let globalVariables: Record<string, number> = {};
vi.mock("@digitalis/suite-base/hooks/useGlobalVariables", () => ({
  default: () => ({ globalVariables }),
}));

type ReducerProps = {
  topics: { topic: string }[];
  addMessages: (previous: undefined, messages: readonly unknown[]) => unknown;
};
let messages: { topic: string; schemaName: string; message: unknown }[] = [];
let subscribed: string[] = [];
vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  useMessageReducer: ({ topics, addMessages }: ReducerProps) => {
    subscribed = topics.map(({ topic }) => topic);
    return addMessages(
      undefined,
      messages.filter(({ topic }) => subscribed.includes(topic)),
    );
  },
}));

const cloud = {
  width: 3,
  height: 1,
  point_step: 8,
  row_step: 24,
  is_bigendian: false,
  fields: [
    { name: "z", offset: 0, datatype: 7, count: 1 },
    { name: "intensity", offset: 4, datatype: 7, count: 1 },
  ],
  data: new Uint8Array(new Float32Array([1, 5, 2, 20, 3, 30]).buffer),
};

describe("getMessagePathDataItems with the points of a cloud", () => {
  const read = (path: string) => {
    const filled = fillInGlobalVariablesInPath(parseMessagePath(path)!, { min: 10, top: 2.5 });
    const event = { topic: "/c", schemaName: "cloud", message: cloud } as unknown as MessageEvent;
    const structure = { structureType: "message", datatype: "cloud", nextByName: {} } as const;
    return getMessagePathDataItems(
      event,
      filled,
      { "/c": { name: "/c", schemaName: "cloud" } },
      { cloud: structure },
      {},
    )?.map(({ value, path: itemPath }) => [itemPath, value]);
  };

  it("reads a field of the matching points, with variables", () => {
    expect(read("/c.points[:]{intensity>$min}{z.@abs<$top}.z")).toEqual([
      ["/c.points[:]{intensity>$min}{z.@abs<$top}.z", 2],
    ]);
  });

  it("reads whole points and single ones", () => {
    expect(read("/c.points[-1]")).toEqual([["/c.points[2]", { z: 3, intensity: 30 }]]);
    expect(read("/c.points[0:1].intensity")?.map(([, value]) => value)).toEqual([5, 20]);
  });

  it("reads one field of all points without making each point", () => {
    expect(read("/c.points[:].z")).toEqual([
      ["/c.points[0].z", 1],
      ["/c.points[1].z", 2],
      ["/c.points[2].z", 3],
    ]);
    expect(read("/c.points[1:2].z.@mul(2)")?.map(([, value]) => value)).toEqual([4, 6]);
    expect(read("/c.points[1:1].nope")).toEqual([["/c.points[1].nope", undefined]]);
  });

  it("filters the message by its points", () => {
    expect(read("/c{points.@length>2}.points[0].z")?.map(([, value]) => value)).toEqual([1]);
    expect(read("/c{points.@length>3}.points[0].z")).toEqual([]);
  });

  it("has nothing for a field the cloud does not have", () => {
    expect(read("/c.points[:]{ring>1}.z")).toEqual([]);
  });
});

describe("usePointFields", () => {
  function Fields({ path }: { path: string }) {
    return <output>{usePointFields(path)?.names.join()}</output>;
  }

  it("reads one message, and only for a path to points", () => {
    messages = [{ topic: "/c", schemaName: "cloud", message: cloud }];
    const { rerender } = render(<Fields path="/c.width" />);
    expect(subscribed).toEqual([]);
    expect(screen.getByRole("status").textContent).toBe("");

    rerender(<Fields path="(/c.points[:].z).@min" />);
    expect(screen.getByRole("status").textContent).toBe("z,intensity");
    expect(subscribed).toEqual([]);

    rerender(<Fields path="/other.points[:].z" />);
    expect(subscribed).toEqual(["/other"]);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("PointFilterInput", () => {
  function setup(initial = "") {
    const onChange = vi.fn();
    function Input() {
      const [value, setValue] = useState(initial);
      return (
        <PointFilterInput
          value={value}
          fields={["z", "intensity"]}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Input />);
    const input = screen.getByRole<HTMLInputElement>("combobox");
    const type = (value: string) => {
      fireEvent.change(input, { target: { value } });
    };
    const title = () => input.closest("[title]")?.getAttribute("title");
    return { input, type, title, onChange };
  }

  it("adds the braces to what is typed", () => {
    const { input, type, onChange } = setup();
    type("z");
    expect(onChange).toHaveBeenLastCalledWith("{z}");
    expect(input.value).toBe("{z}");
  });

  it("accepts any field while the fields are not known", () => {
    globalVariables = {};
    render(<PointFilterInput value="{ring>3}" fields={[]} onChange={() => {}} />);
    expect(screen.getByRole("combobox").closest("[title]")).toBeNull();
  });

  it("says what is wrong", () => {
    globalVariables = {};
    const { type, title } = setup("{z<2}");
    expect(title()).toBeUndefined();
    type("{zz<2}");
    expect(title()).toMatch(/zz/);
    type("{z<$top}");
    expect(title()).toBe("Variable $top is not set");
  });
});
