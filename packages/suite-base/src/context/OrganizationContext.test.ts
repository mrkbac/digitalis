/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { renderHook, waitFor } from "@testing-library/react";

import { Schemas, fetchCurrentSession } from "@digitalis/suite-base/api/organization/client";
import { startSilentLogin } from "@digitalis/suite-base/api/organization/oidc";

import { useOrganizationSession } from "./OrganizationContext";

vi.mock("@digitalis/suite-base/api/organization/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/api/organization/client")>()),
  fetchCurrentSession: vi.fn(),
}));

vi.mock("@digitalis/suite-base/api/organization/oidc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/api/organization/oidc")>()),
  startSilentLogin: vi.fn(),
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

  it("keeps loading while a silent login leaves the page, and offers login when it can't", async () => {
    const oidc = { issuer: "https://idp.example", clientId: "app", scopes: [], silentLogin: true };
    fetchSession.mockResolvedValue({ status: "unauthenticated", oidc });
    vi.mocked(startSilentLogin).mockResolvedValueOnce(true);
    const first = renderHook(() => useOrganizationSession(API_URL));
    await waitFor(() => {
      expect(startSilentLogin).toHaveBeenCalledWith(oidc);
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
});
