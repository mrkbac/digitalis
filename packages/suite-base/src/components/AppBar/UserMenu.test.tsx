// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { contributedCommands } from "@digitalis/suite-base/components/CommandPalette/contributedCommands";
import { useOrganization } from "@digitalis/suite-base/context/OrganizationContext";
import type { IDataSourceFactory } from "@digitalis/suite-base/context/PlayerSelectionContext";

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

describe("UserMenu commands", () => {
  const props = { accountSources: [], handleClose, open: false };

  it("asks before logging out from the command palette", async () => {
    render(<UserMenu {...props} />);
    const command = contributedCommands().find(({ id }) => id === "account.logout")!;
    act(() => {
      command.run!();
    });
    expect(screen.getByRole("dialog")).toHaveTextContent("logOutTitle");
    expect(logout).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "logOut" }));
    });
    expect(logout).toHaveBeenCalledOnce();
  });

  it("offers signing in only while signed out", () => {
    const login = vi.fn(async () => {});
    vi.mocked(useOrganization).mockReturnValue({
      status: "unauthenticated",
      login,
    } as unknown as ReturnType<typeof useOrganization>);
    render(<UserMenu {...props} />);
    const commands = contributedCommands();
    expect(commands.map(({ id }) => id)).toEqual(["account.login"]);
    commands[0]!.run!();
    expect(login).toHaveBeenCalledOnce();
  });
});

describe("UserMenu sections", () => {
  const source = {
    id: "example",
    AccountMenuItems: () => <li>source account</li>,
  } as unknown as IDataSourceFactory;

  function renderMenu(accountSources: IDataSourceFactory[]) {
    render(
      <UserMenu
        accountSources={accountSources}
        handleClose={handleClose}
        open
        anchorEl={document.body}
      />,
    );
  }

  it.each([
    ["signed in", undefined, "logOut"],
    ["signed out", { status: "unauthenticated", login: vi.fn() }, "signInToServer"],
  ])("separates the app login from a source's account when %s", (_name, organization, item) => {
    if (organization) {
      vi.mocked(useOrganization).mockReturnValue(
        organization as unknown as ReturnType<typeof useOrganization>,
      );
    }
    renderMenu([source]);
    const separator = screen.getByRole("separator");
    expect(separator.previousElementSibling).toHaveTextContent(item);
    expect(separator.nextElementSibling).toHaveTextContent("source account");
  });

  it("has no separator with a single section", () => {
    renderMenu([]);
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("has no separator without an app login", () => {
    vi.mocked(useOrganization).mockReturnValue({ status: "disabled" });
    renderMenu([source]);
    expect(screen.getByText("source account")).toBeInTheDocument();
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("mounts a source's account only while the menu is open", () => {
    const props = { accountSources: [source], handleClose, anchorEl: document.body };
    const { rerender } = render(<UserMenu {...props} open={false} />);
    expect(screen.queryByText("source account")).not.toBeInTheDocument();
    rerender(<UserMenu {...props} open />);
    expect(screen.getByText("source account")).toBeInTheDocument();
  });
});
