// SPDX-License-Identifier: MPL-2.0

import { create } from "zustand";

/** What to put into the box, and which part of it typing replaces; all of it if left out */
export type GoToRequest = { text: string; selection?: { start: number; end: number } };

/** The "Go to" box over the panels, so menus and panels can open it. */
export const useGoToStore = create<{
  isOpen: boolean;
  /** Kept while the box is closed, so that it can go on with the same search */
  text: string;
  /** A new object each time the box is asked for, which moves the cursor into it */
  request: GoToRequest | undefined;
  show: (request?: GoToRequest) => void;
  hide: () => void;
  setText: (text: string) => void;
}>()((set) => ({
  isOpen: false,
  text: "",
  request: undefined,
  show: (request) => {
    set((state) => {
      const next = request ?? { text: state.text };
      return { isOpen: true, text: next.text, request: { ...next } };
    });
  },
  hide: () => {
    set({ isOpen: false });
  },
  setText: (text) => {
    set({ text });
  },
}));
