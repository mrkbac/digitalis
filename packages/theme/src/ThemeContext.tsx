// SPDX-License-Identifier: MPL-2.0

import { createContext, useContext } from "react";

import { type Theme, themes } from "./theme";

const ThemeContext = createContext<Theme>(themes.light);

/** Provides the theme to code that draws. ThemeProvider in suite-base also sets it for CSS. */
export const ThemeContextProvider = ThemeContext.Provider;

/** Theme values for drawings and measurements. Styles use the CSS variables of theme.css. */
export function useTheme(): Theme {
  return useContext(ThemeContext);
}
