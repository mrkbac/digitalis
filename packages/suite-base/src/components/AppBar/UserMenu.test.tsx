// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { useOrganization } from "@digitalis/suite-base/context/OrganizationContext";

import { UserMenu } from "./UserMenu";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@digitalis/suite-base/context/OrganizationContext", () => ({
  useOrganization: vi.fn(),
}));

const logout = vi.fn();
const handleClose = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useOrganization).mockReturnValue({
    status: "authenticated",
    session: { user: { displayName: "Jane" }, organizations: [], links: [] },
    logout,
  } as unknown as ReturnType<typeof useOrganization>);
});

function openMenu() {
  render(<UserMenu accountSources={[]} handleClose={handleClose} open anchorEl={document.body} />);
  fireEvent.click(screen.getByRole("menuitem", { name: "logOut" }));
  return screen.getByRole("dialog");
}

describe("UserMenu log out", () => {
  it("asks first and says what happens; cancel keeps the session", () => {
    const dialog = openMenu();
    expect(handleClose).toHaveBeenCalledOnce();
    expect(dialog).toHaveTextContent("logOutTitle");
    expect(dialog).toHaveTextContent("logOutPrompt");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(logout).not.toHaveBeenCalled();
  });

  it("logs out once confirmed", async () => {
    openMenu();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "logOut" }));
    });
    expect(logout).toHaveBeenCalledOnce();
  });
});
