/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook, waitFor } from "@testing-library/react";

import { Schemas, fetchCurrentSession } from "@digitalis/suite-base/api/organization/client";
import { hasTokens, logout, startSilentLogin } from "@digitalis/suite-base/api/organization/oidc";
import * as mapCache from "@digitalis/suite-base/panels/Map/mapCache";
import { openedFiles } from "@digitalis/suite-base/panels/Map/openedFiles";

import { useOrganizationSession } from "./OrganizationContext";

vi.mock("@digitalis/suite-base/api/organization/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/api/organization/client")>()),
  fetchCurrentSession: vi.fn(),
}));

vi.mock("@digitalis/suite-base/api/organization/oidc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/api/organization/oidc")>()),
  startSilentLogin: vi.fn(),
  hasTokens: vi.fn(async () => false),
  logout: vi.fn(),
}));

const API_URL = "https://api.example.com";
const session: Schemas["CurrentSession"] = {
  user: { id: "user-1", displayName: "Me" },
  links: [],
  organizations: [],
};
const fetchSession = vi.mocked(fetchCurrentSession);

describe("useOrganizationSession", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(startSilentLogin).mockResolvedValue(false);
  });

  it("starts from the cached session and keeps it while the API is unreachable", async () => {
    fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
    const first = renderHook(() => useOrganizationSession(API_URL));
    expect(first.result.current.status).toBe("loading");
    await waitFor(() => {
      expect(first.result.current.status).toBe("authenticated");
    });
    first.unmount();

    fetchSession.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    expect(result.current.status).toBe("authenticated");
    await waitFor(() => {
      expect(fetchSession).toHaveBeenCalledTimes(2);
    });
    expect(result.current).toMatchObject({ status: "authenticated", session });
    expect(console.warn).toHaveBeenCalled();
    vi.mocked(console.warn).mockClear();
  });

  it("clears opened map files on sign-out, also when clearing the map cache fails", async () => {
    await openedFiles.set("id", "content");
    vi.spyOn(mapCache, "clearMapCache").mockRejectedValueOnce(new Error("denied"));
    fetchSession.mockResolvedValue({ status: "authenticated", session });
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(result.current.status).toBe("authenticated");
    });
    if (result.current.status === "authenticated") {
      result.current.logout();
    }
    await waitFor(() => {
      expect(logout).toHaveBeenCalledOnce();
    });
    expect(await openedFiles.get("id")).toBeUndefined();
    expect(console.warn).toHaveBeenCalled();
    vi.mocked(console.warn).mockClear();
  });

  it("keeps the storage when the API confirms the cached session", async () => {
    fetchSession.mockResolvedValue({ status: "authenticated", session });
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(first.result.current.status).toBe("authenticated");
    });
    first.unmount();

    const { result } = renderHook(() => useOrganizationSession(API_URL));
    const initial = result.current;
    await waitFor(() => {
      expect(fetchSession).toHaveBeenCalledTimes(2);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBe(initial);
  });

  it("drops the cached session when the API says it is logged out", async () => {
    fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(first.result.current.status).toBe("authenticated");
    });
    first.unmount();

    fetchSession.mockResolvedValueOnce({ status: "unauthenticated", oidc: null });
    const second = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(second.result.current.status).toBe("unauthenticated");
    });
    second.unmount();

    fetchSession.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    expect(result.current.status).toBe("loading");
  });

  it("starts logged out without waiting, once the API said that only the user can log in", async () => {
    const oidc = { issuer: "https://idp.example", clientId: "app", scopes: [] };
    fetchSession.mockResolvedValueOnce({ status: "unauthenticated", oidc });
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(first.result.current.status).toBe("unauthenticated");
    });
    first.unmount();

    fetchSession.mockReturnValueOnce(new Promise(() => {}));
    const second = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(second.result.current).toMatchObject({
        status: "unauthenticated",
        login: expect.any(Function),
      });
    });
    second.unmount();

    // Someone logged in since: the layouts of that account must not wait behind the local ones
    vi.mocked(hasTokens).mockResolvedValueOnce(true);
    fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
    const third = renderHook(() => useOrganizationSession(API_URL));
    expect(third.result.current.status).toBe("loading");
    await waitFor(() => {
      expect(third.result.current.status).toBe("authenticated");
    });
  });

  it("waits for the API on every start while it offers a silent login", async () => {
    const oidc = { issuer: "https://idp.example", clientId: "app", scopes: [], silentLogin: true };
    fetchSession.mockResolvedValueOnce({ status: "unauthenticated", oidc });
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(first.result.current.status).toBe("unauthenticated");
    });
    first.unmount();

    fetchSession.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.status).toBe("loading");
  });

  it("starts logged out in a program that keeps no tokens, also the first time", async () => {
    vi.stubGlobal("digitalisLoginHost", {});
    fetchSession.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(result.current.status).toBe("unauthenticated");
    });
    vi.unstubAllGlobals();
  });

  it("keeps loading while a silent login leaves the page, and offers login when it can't", async () => {
    const oidc = { issuer: "https://idp.example", clientId: "app", scopes: [], silentLogin: true };
    fetchSession.mockResolvedValue({ status: "unauthenticated", oidc });
    vi.mocked(startSilentLogin).mockResolvedValueOnce(true);
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(startSilentLogin).toHaveBeenCalledWith(oidc, expect.any(AbortSignal));
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(first.result.current.status).toBe("loading");
    first.unmount();

    vi.mocked(startSilentLogin).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(result.current).toMatchObject({
        status: "unauthenticated",
        login: expect.any(Function),
      });
    });
    expect(console.warn).toHaveBeenCalled();
    vi.mocked(console.warn).mockClear();
  });

  it("ignores a silent login that fails after the server changed", async () => {
    const oidc = { issuer: "https://idp.example", clientId: "app", scopes: [], silentLogin: true };
    let fail: (error: Error) => void = () => {};
    fetchSession.mockResolvedValueOnce({ status: "unauthenticated", oidc });
    vi.mocked(startSilentLogin).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const { result, rerender } = renderHook(({ url }) => useOrganizationSession(url), {
      initialProps: { url: API_URL },
    });
    await waitFor(() => {
      expect(startSilentLogin).toHaveBeenCalled();
    });

    fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
    rerender({ url: "https://other.example.com" });
    await waitFor(() => {
      expect(result.current.status).toBe("authenticated");
    });
    fail(new Error("aborted"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.status).toBe("authenticated");
  });

  it.each([
    { event: "the browser is back online", target: window, type: "online" },
    { event: "the tab is shown again", target: document, type: "visibilitychange" },
  ])("tries again when $event, without leaving the page to log in", async ({ target, type }) => {
    const oidc = { issuer: "https://idp.example", clientId: "app", scopes: [], silentLogin: true };
    vi.mocked(startSilentLogin).mockClear();
    fetchSession.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(result.current.status).toBe("unavailable");
    });

    fetchSession.mockResolvedValueOnce({ status: "unauthenticated", oidc });
    act(() => {
      target.dispatchEvent(new Event(type));
    });

    await waitFor(() => {
      expect(result.current).toMatchObject({
        status: "unauthenticated",
        login: expect.any(Function),
      });
    });
    expect(startSilentLogin).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
    vi.mocked(console.warn).mockClear();
  });

  it("offers to log in instead of swapping the layouts when a retry finds a session", async () => {
    fetchSession.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(first.result.current.status).toBe("unavailable");
    });

    fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => {
      expect(first.result.current).toMatchObject({
        status: "unauthenticated",
        login: expect.any(Function),
      });
    });
    first.unmount();

    // The page loaded again, as its login does
    fetchSession.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useOrganizationSession(API_URL));
    expect(result.current).toMatchObject({ status: "authenticated", session });
    expect(console.warn).toHaveBeenCalled();
    vi.mocked(console.warn).mockClear();
  });

  it("asks again when the browser comes online while the first request is failing", async () => {
    let fail: (error: Error) => void = () => {};
    fetchSession.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
    const { result } = renderHook(() => useOrganizationSession(API_URL));

    window.dispatchEvent(new Event("online"));
    fail(new TypeError("Failed to fetch"));

    await waitFor(() => {
      expect(result.current.status).toBe("authenticated");
    });
  });

  describe("when the browser comes online while an app on a saved session is starting", () => {
    async function startOnSavedSession() {
      fetchSession.mockResolvedValueOnce({ status: "authenticated", session });
      const first = renderHook(() => useOrganizationSession(API_URL));
      await waitFor(() => {
        expect(first.result.current.status).toBe("authenticated");
      });
      first.unmount();

      let fail: (error: Error) => void = () => {};
      fetchSession.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      );
      const { result } = renderHook(() => useOrganizationSession(API_URL));
      return {
        result,
        comeOnline: () => {
          window.dispatchEvent(new Event("online"));
          fail(new TypeError("Failed to fetch"));
        },
      };
    }

    it("keeps the running session when the second answer has another one", async () => {
      const { result, comeOnline } = await startOnSavedSession();
      const initial = result.current;
      const changed = { ...session, user: { id: "user-1", displayName: "Renamed" } };
      fetchSession.mockResolvedValueOnce({ status: "authenticated", session: changed });

      comeOnline();

      await waitFor(() => {
        expect(localStorage.getItem("lichtblick.organization.session")).toContain("Renamed");
      });
      expect(result.current).toBe(initial);
    });

    it("offers to log in without leaving the page when the login has ended", async () => {
      const oidc = {
        issuer: "https://idp.example",
        clientId: "app",
        scopes: [],
        silentLogin: true,
      };
      vi.mocked(startSilentLogin).mockClear();
      const { result, comeOnline } = await startOnSavedSession();
      fetchSession.mockResolvedValueOnce({ status: "unauthenticated", oidc });

      comeOnline();

      await waitFor(() => {
        expect(result.current.status).toBe("unauthenticated");
      });
      expect(startSilentLogin).not.toHaveBeenCalled();
    });
  });
});
