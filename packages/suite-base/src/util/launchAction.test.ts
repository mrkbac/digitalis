/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { readLastFile, writeLastFile } from "./lastFileSource";
import { takeStartAction, useLaunchAction } from "./launchAction";

const LAST_FILE = { sourceId: "mcap-local-file", title: "example.mcap", recentId: "1" };

describe("takeStartAction", () => {
  beforeEach(() => {
    useLaunchAction.setState({ action: undefined });
    writeLastFile(LAST_FILE);
  });
  afterEach(() => {
    window.history.replaceState(undefined, "", "/");
    writeLastFile(undefined);
  });

  it("takes the action off the address and replaces the file a reload would reopen", () => {
    window.history.replaceState(undefined, "", "/?open=connect&workspace=a");
    takeStartAction();
    expect(useLaunchAction.getState().action).toBe("connect");
    expect(window.location.search).toBe("?workspace=a");
    expect(readLastFile()).toBeUndefined();
  });

  it.each(["/", "/?open=nonsense", "/?ds=remote-file"])("leaves %s as it is", (address) => {
    window.history.replaceState(undefined, "", address);
    takeStartAction();
    expect(useLaunchAction.getState().action).toBeUndefined();
    expect(window.location.pathname + window.location.search).toBe(address);
    expect(readLastFile()).toEqual(LAST_FILE);
  });
});
