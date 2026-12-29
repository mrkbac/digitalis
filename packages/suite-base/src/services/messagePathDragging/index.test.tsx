/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";

import { DraggedMessagePath } from "@digitalis/suite-base/components/PanelExtensionAdapter";

import { MessagePathSelectionProvider } from "./MessagePathSelectionProvider";
import { useMessagePathDrag, useMessagePathDrop } from "./index";

const speed: DraggedMessagePath = {
  path: "/odom.speed",
  rootSchemaName: "pkg/Odom",
  isTopic: false,
  isLeaf: true,
  topicName: "/odom",
};
const heading: DraggedMessagePath = { ...speed, path: "/odom.heading" };

function Source({ selected }: { selected: boolean }) {
  const { dragRef } = useMessagePathDrag({ item: speed, selected, sourcePanelId: "Plot!1" });
  return <div ref={dragRef}>source</div>;
}

function Target({ panelId, onDrop }: { panelId: string; onDrop: (paths: unknown) => void }) {
  const drop = useMessagePathDrop(panelId);
  const { setMessagePathDropConfig } = drop;
  useEffect(() => {
    setMessagePathDropConfig({
      getDropStatus: () => ({ canDrop: true, effect: "add" }),
      handleDrop: onDrop,
    });
  }, [onDrop, setMessagePathDropConfig]);
  return (
    <div ref={drop.connectMessagePathDropTarget}>
      target<span data-testid="message">{drop.dropMessage}</span>
    </div>
  );
}

async function nextFrame() {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}

async function dragOverTarget({ selected, panelId }: { selected: boolean; panelId: string }) {
  const onDrop = vi.fn();
  render(
    <MessagePathSelectionProvider getSelectedItems={() => [speed, heading]}>
      <Source selected={selected} />
      <Target panelId={panelId} onDrop={onDrop} />
    </MessagePathSelectionProvider>,
  );
  const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), types: [], items: [] };
  // The drag library asks the page what is under the pointer; jsdom has no layout
  document.elementFromPoint = () => screen.getByText("source");
  fireEvent.dragStart(screen.getByText("source"), { dataTransfer });
  await nextFrame();
  fireEvent.dragEnter(screen.getByText("target"), { dataTransfer });
  await nextFrame();
  return { onDrop, drop: () => fireEvent.drop(screen.getByText("target"), { dataTransfer }) };
}

describe("dragging message paths", () => {
  afterEach(() => {
    fireEvent.dragEnd(window);
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  it("drops the dragged path when it isn't part of the selection", async () => {
    const { onDrop, drop } = await dragOverTarget({ selected: false, panelId: "Plot!2" });
    expect(screen.getByTestId("message").textContent).toBe("Add /odom.speed");

    drop();

    expect(onDrop).toHaveBeenCalledExactlyOnceWith([speed]);
    expect(screen.getByTestId("message").textContent).toBe("");
  });

  it("drops the whole selection when a selected path is dragged", async () => {
    const { onDrop, drop } = await dragOverTarget({ selected: true, panelId: "Plot!2" });
    expect(screen.getByTestId("message").textContent).toBe("Add /odom.speed and 1 more");

    drop();

    expect(onDrop).toHaveBeenCalledExactlyOnceWith([speed, heading]);
  });

  it("ignores a drop on the panel the drag started in", async () => {
    const { onDrop, drop } = await dragOverTarget({ selected: false, panelId: "Plot!1" });
    expect(screen.getByTestId("message").textContent).toBe("");

    drop();

    expect(onDrop).not.toHaveBeenCalled();
  });
});
