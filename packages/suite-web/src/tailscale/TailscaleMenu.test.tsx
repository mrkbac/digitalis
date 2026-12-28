// SPDX-License-Identifier: MPL-2.0
// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { openDialog } from "@digitalis/suite-base/i18n/en/openDialog";
import { Menu, MenuList } from "@digitalis/suite-base/ui";

import TailscaleMenu from "./TailscaleMenu";
import type { SessionStatus } from "./worker";

const start = vi.fn();
const logout = vi.fn();
const close = vi.fn();
let status: SessionStatus;
let server: string | undefined;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: keyof typeof openDialog, options?: { context?: "headscale" }) =>
      options?.context && `${key}_${options.context}` in openDialog
        ? openDialog[`${key}_${options.context}` as keyof typeof openDialog]
        : openDialog[key],
  }),
}));
vi.mock("./TailscaleAccount", () => ({
  useTailscaleAccount: () => ({ status, server, start, logout }),
}));

function showMenu() {
  return render(
    <MenuList>
      <TailscaleMenu onClose={close} />
    </MenuList>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  status = { state: "Running", peers: [] };
  server = undefined;
});
afterEach(cleanup);

describe("Tailscale profile menu", () => {
  it("keeps the account menu open while tabbing through the question", () => {
    const menuClose = vi.fn();
    render(
      <Menu open anchorEl={document.body} onClose={menuClose}>
        <TailscaleMenu onClose={close} />
      </Menu>,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out of Tailscale" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Tab" });
    expect(menuClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("starts the account client on open and links to Tailscale for sign-in", () => {
    status = { state: "NeedsLogin", peers: [], login: "https://login.tailscale.com/" };
    showMenu();
    expect(start).toHaveBeenCalledOnce();
    const link = screen.getByRole("menuitem", { name: "Sign in to Tailscale" });
    expect(link.getAttribute("href")).toBe(status.login);
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it.each<[SessionStatus, string]>([
    [{ state: "Running", peers: [], user: "jane@example.com" }, openDialog.tailscaleLogout],
    [
      { state: "NeedsMachineAuth", peers: [], user: "jane@example.com" },
      openDialog.tailscaleApproval,
    ],
  ])("shows the Tailscale user under the section title (%j)", (next, item) => {
    status = next;
    showMenu();
    expect(screen.getByText("Tailscale").textContent).toBe("Tailscalejane@example.com");
    expect(screen.getByRole("menuitem").textContent).toBe(item);
  });

  it.each<[SessionStatus, string]>([
    [{ state: "Starting", peers: [] }, openDialog.tailscaleStarting],
    [{ state: "LoggedOut", peers: [] }, openDialog.tailscaleLogin],
  ])("shows only the section title without a user (%j)", (next, item) => {
    status = next;
    showMenu();
    expect(screen.getByText("Tailscale").textContent).toBe("Tailscale");
    expect(screen.getByRole("menuitem").textContent).toBe(item);
  });

  it("names the Headscale server it signs in to", () => {
    server = "https://headscale.example.com";
    status = { state: "NeedsLogin", peers: [], login: `${server}/register/example` };
    showMenu();
    expect(screen.queryByText("Tailscale")).toBeNull();
    expect(screen.getByText("Headscale").textContent).toBe("Headscaleheadscale.example.com");
    expect(
      screen
        .getByRole("menuitem", { name: openDialog.tailscaleLogin_headscale })
        .getAttribute("href"),
    ).toBe(status.login);
  });

  it.each([
    ["jane@example.com", 1],
    [undefined, 0],
  ])("offers sign-out during a server outage only to a signed-in user (%s)", (user, count) => {
    server = "https://headscale.example.com";
    status = { state: "Starting", peers: [], error: "tailscaleServerUnreachable", user };
    showMenu();
    expect(
      screen.queryAllByRole("menuitem", { name: openDialog.tailscaleLogout_headscale }),
    ).toHaveLength(count);
  });

  it("shows sign-out without putting device connections in the account menu", async () => {
    status = { state: "Running", peers: [{ name: "device.example.ts.net", online: true }] };
    showMenu();
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out of Tailscale" }));
    expect(screen.getByRole("dialog").textContent).toContain(openDialog.tailscaleLogoutPrompt);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    expect(logout).not.toHaveBeenCalled();
  });

  it("signs out only after confirming", async () => {
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out of Tailscale" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Tailscale" }));
    await vi.waitFor(() => {
      expect(logout).toHaveBeenCalledOnce();
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps the question up when the status changes while asking", async () => {
    const { rerender } = showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out of Tailscale" }));
    status = { state: "Starting", peers: [] };
    rerender(
      <MenuList>
        <TailscaleMenu onClose={close} />
      </MenuList>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Tailscale" }));
    await vi.waitFor(() => {
      expect(logout).toHaveBeenCalledOnce();
    });
  });

  it("offers retry on failure and allows clearing a failed stored identity", async () => {
    status = { state: "Failed", peers: [], error: "tailscaleStorageError" };
    showMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Retry Tailscale connection" }));
    expect(start).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("menuitem", { name: "Sign out of Tailscale" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Tailscale" }));
    await vi.waitFor(() => {
      expect(logout).toHaveBeenCalledOnce();
    });
    expect(close).toHaveBeenCalledOnce();
  });
});
