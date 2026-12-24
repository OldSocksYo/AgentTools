import { getCurrentWindow } from "@tauri-apps/api/window";

/** Built-in looks: flat Quiet Instrument + modern surface packs. */
export type ThemePreference =
  | "light"
  | "dark"
  | "system"
  | "glass"
  | "aurora"
  | "noir";

export const THEME_OPTIONS: { value: ThemePreference; label: string; group: "base" | "look" }[] =
  [
    { value: "light", label: "浅色", group: "base" },
    { value: "dark", label: "深色", group: "base" },
    { value: "system", label: "跟随系统", group: "base" },
    { value: "glass", label: "磨砂玻璃", group: "look" },
    { value: "aurora", label: "极光渐变", group: "look" },
    { value: "noir", label: "墨夜", group: "look" },
  ];

const STORAGE_KEY = "agenttools.theme";
const KNOWN = new Set<ThemePreference>(THEME_OPTIONS.map((item) => item.value));

/** Fixed chrome fill over the painted glass backdrop (no user slider). */
const GLASS_FILL = 0.7;

export function themeUsesGlass(preference: ThemePreference): boolean {
  return preference === "glass" || preference === "aurora" || preference === "noir";
}

export function readThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && KNOWN.has(raw as ThemePreference)) {
      return raw as ThemePreference;
    }
  } catch {
    // Private mode or blocked storage: follow the system.
  }
  return "system";
}

export function writeThemePreference(preference: ThemePreference) {
  try {
    localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Ignore quota / privacy errors; the in-memory choice still applies.
  }
}

/** Push fill percentages used by glass / aurora / noir CSS. */
export function applyGlassOpacity() {
  const fill = Math.round(GLASS_FILL * 100);
  const root = document.documentElement;
  root.style.setProperty("--glass-rail-fill", `${Math.max(28, fill - 14)}%`);
  root.style.setProperty("--glass-paper-fill", `${Math.max(78, Math.min(96, fill + 6))}%`);
  root.style.setProperty("--glass-overlay-fill", `${Math.max(90, Math.min(98, fill + 12))}%`);
  root.style.setProperty("--glass-wash-fill", `${Math.max(22, fill - 22)}%`);
}

/** Native title-bar / color-scheme polarity for a preference. */
export function resolvedTheme(preference: ThemePreference): "light" | "dark" {
  if (preference === "dark" || preference === "noir") {
    return "dark";
  }
  if (preference === "light" || preference === "glass" || preference === "aurora") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Keep the native window opaque. Glass looks are painted in CSS only —
 * OS Acrylic was dropped to avoid show/minimize opacity flashes.
 */
export async function syncWindowMaterial(_preference: ThemePreference): Promise<void> {
  const root = document.documentElement;
  root.classList.remove("window-mica", "window-mica-fallback");
  delete root.dataset.mica;
  delete root.dataset.micaEffect;
  try {
    await getCurrentWindow().clearEffects();
  } catch {
    // ignore — may already be clear / not in Tauri
  }
}

export function applyThemePreference(preference: ThemePreference) {
  const root = document.documentElement;
  if (preference === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", preference);
  }
  const resolved = resolvedTheme(preference);
  root.style.colorScheme = resolved;
  applyGlassOpacity();
  void syncNativeTheme(preference, resolved);
  void syncWindowMaterial(preference);
}

async function syncNativeTheme(
  preference: ThemePreference,
  resolved: "light" | "dark",
) {
  try {
    const windowHandle = getCurrentWindow();
    if (preference === "system") {
      await windowHandle.setTheme(null);
    } else {
      await windowHandle.setTheme(resolved);
    }
  } catch {
    // Title bar theming is optional; content theme still applies.
  }
}

export function subscribeSystemTheme(onChange: () => void): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const handler = () => onChange();
  media.addEventListener("change", handler);
  return () => media.removeEventListener("change", handler);
}
