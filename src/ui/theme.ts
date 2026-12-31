import { getCurrentWindow } from "@tauri-apps/api/window";

/** Built-in looks: flat Quiet Instrument + modern surface packs. */
export type ThemePreference =
  | "light"
  | "dark"
  | "system"
  | "glass"
  | "aurora"
  | "noir";

/** Mutually exclusive themes — not mixable “base + atmosphere”. */
export const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  /** Short polarity hint shown under the label. */
  hint: string;
  /** Mini preview fills for settings / menu swatches (CSS colors). */
  swatch: { a: string; b: string };
}[] = [
  {
    value: "light",
    label: "浅色",
    hint: "平面浅色",
    swatch: { a: "#f4f6f7", b: "#2f6f8f" },
  },
  {
    value: "dark",
    label: "深色",
    hint: "平面深色",
    swatch: { a: "#151b20", b: "#6aa8c4" },
  },
  {
    value: "system",
    label: "跟随系统",
    hint: "随系统浅/深",
    swatch: { a: "#eceff1", b: "#1e2226" },
  },
  {
    value: "glass",
    label: "磨砂玻璃",
    hint: "浅色氛围",
    swatch: { a: "#e8e8e8", b: "#2f6f8f" },
  },
  {
    value: "aurora",
    label: "极光渐变",
    hint: "浅色氛围",
    swatch: { a: "#d5dce4", b: "#3a6f88" },
  },
  {
    value: "noir",
    label: "墨夜",
    hint: "深色氛围",
    swatch: { a: "#12151a", b: "#7ebfd8" },
  },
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
