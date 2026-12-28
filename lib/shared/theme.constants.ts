import type { ThemePreference } from "../types";

/** The attribute `@handijitcom/ui/design` reads: `<html data-theme="dark">`. Kept equal by a test. */
const THEME_ATTRIBUTE = "data-theme" as const;

/** The `localStorage` key the `@handijitcom/ui/design` boot script reads. Kept equal by a test. */
const THEME_STORAGE_KEY = "hd-theme" as const;

/** Every theme preference, in the order a settings screen lists them. */
const THEME_PREFERENCES: readonly ThemePreference[] = [
  "system",
  "light",
  "dark",
];

/** The theme a program starts in until its user picks another. */
const DEFAULT_THEME_PREFERENCE: ThemePreference = "light";

export {
  DEFAULT_THEME_PREFERENCE,
  THEME_ATTRIBUTE,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
};
