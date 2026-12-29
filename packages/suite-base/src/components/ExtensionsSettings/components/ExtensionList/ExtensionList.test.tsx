/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Mock } from "vitest";
import "@testing-library/jest-dom/vitest";

import ExtensionList from "@digitalis/suite-base/components/ExtensionsSettings/components/ExtensionList/ExtensionList";
import { useExtensionOperations } from "@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionOperations";
import { useExtensionCatalog } from "@digitalis/suite-base/context/ExtensionCatalogContext";
import { ExtensionMarketplaceDetail } from "@digitalis/suite-base/context/ExtensionMarketplaceContext";
import ExtensionBuilder from "@digitalis/suite-base/testing/builders/ExtensionBuilder";

const narrowWindow = vi.hoisted(() => ({ value: false }));
vi.mock("@digitalis/suite-base/hooks/useNarrowWindow", () => ({
  useNarrowWindow: () => narrowWindow.value,
}));

vi.mock("@digitalis/suite-base/context/ExtensionCatalogContext", () => ({
  useExtensionCatalog: vi.fn(),
}));

vi.mock("@digitalis/suite-base/ui/toast", () => ({ showToast: vi.fn(), closeToast: vi.fn() }));

function extension(
  props: Partial<ExtensionMarketplaceDetail> & { id: string },
): ExtensionMarketplaceDetail {
  return {
    ...ExtensionBuilder.extensionMarketplaceDetail({ name: props.id, ...props }),
    // The builder fills an undefined namespace with a random one
    namespace: props.namespace,
  };
}

describe("ExtensionList", () => {
  const uninstallExtension = vi.fn();
  const selectExtension = vi.fn();

  function mockInstalled(installedExtensions: { id: string; namespace: string }[]) {
    (useExtensionCatalog as Mock).mockImplementation((selector) =>
      selector({ installedExtensions, uninstallExtension }),
    );
  }

  const List = ({
    entries,
    installed,
  }: {
    entries: ExtensionMarketplaceDetail[];
    installed: boolean;
  }) => (
    <ExtensionList
      operations={useExtensionOperations()}
      title="Heading"
      entries={entries}
      installed={installed}
      selectExtension={selectExtension}
    />
  );
  const list = (entries: ExtensionMarketplaceDetail[], { installed = false } = {}) => (
    <List entries={entries} installed={installed} />
  );

  beforeEach(() => {
    vi.clearAllMocks();
    narrowWindow.value = false;
    mockInstalled([]);
  });

  it("shows every extension at once below a heading with their number", () => {
    render(list(Array.from({ length: 44 }, (_, i) => extension({ id: `test.ext-${i}` }))));

    expect(screen.getByRole("heading", { name: "Heading 44" })).toBeInTheDocument();
    expect(screen.getAllByTestId("extension-list-entry")).toHaveLength(44);
    expect(screen.getAllByRole("button", { name: "Install" })).toHaveLength(44);
  });

  it.each(["1.2.3", "v1.2.3"])("shows version %s without a v, publisher and description", (v) => {
    render(
      list([extension({ id: "a", version: v, publisher: "Someone", description: "What it does" })]),
    );

    expect(screen.getByText("1.2.3 · Someone")).toBeInTheDocument();
    expect(screen.getByText("What it does")).toBeInTheDocument();
  });

  it.each([true, false])("opens the details of an extension with installed %s", (installed) => {
    const entry = extension({ id: "a", name: "Name" });
    render(list([entry], { installed }));

    fireEvent.click(screen.getByText("Name"));

    expect(selectExtension).toHaveBeenCalledWith({ installed, entry });
  });

  it("uninstalls the installed copy, whose ID can differ in case and spacing", async () => {
    mockInstalled([{ id: "Some One.thing", namespace: "local" }]);
    render(
      list([extension({ id: "a.other" }), extension({ id: "someone.thing", name: "Thing" })], {
        installed: true,
      }),
    );
    const row = screen.getAllByTestId("extension-list-entry")[1]!;

    fireEvent.click(within(row).getByRole("button", { name: "Uninstall" }));

    await waitFor(() => {
      expect(uninstallExtension).toHaveBeenCalledWith("local", "Some One.thing");
    });
    expect(selectExtension).not.toHaveBeenCalled();
  });

  it("keeps the action button element when the entries update", () => {
    const entry = extension({ id: "a" });
    const { rerender } = render(list([entry], { installed: true }));
    const button = screen.getByRole("button", { name: "Uninstall" });

    rerender(list([{ ...entry }], { installed: true }));

    // A click already in progress still lands on the same element
    expect(screen.getByRole("button", { name: "Uninstall" })).toBe(button);
  });

  it("has touch-size buttons in a narrow window", () => {
    narrowWindow.value = true;
    render(list([extension({ id: "a" })], { installed: true }));

    expect(screen.getByRole("button", { name: "Uninstall" })).toHaveClass("ui-Button-large");
  });
});
