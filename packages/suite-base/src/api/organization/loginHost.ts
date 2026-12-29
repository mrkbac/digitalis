// SPDX-License-Identifier: MPL-2.0

/**
 * Logs in for the app when a program shows it in a frame, where the login page and passkeys don't
 * work. The VS Code extension offers this, see vscode-extension/login.js.
 */
export type LoginHost = {
  /** Where the login page sends the user afterwards. */
  redirectUri: () => Promise<string>;
  /**
   * Shows the login page in the browser and resolves with the address it led back to, or undefined
   * if the user cancelled.
   */
  openLogin: (url: string) => Promise<string | undefined>;
  /** The tokens that all windows of the program share. */
  readTokens: () => Promise<string | undefined>;
  writeTokens: (tokens: string | undefined) => Promise<void>;
  showError: (message: string) => Promise<void>;
};

declare global {
  interface Window {
    digitalisLoginHost?: LoginHost;
  }
}

export const loginHost = (): LoginHost | undefined => window.digitalisLoginHost;
