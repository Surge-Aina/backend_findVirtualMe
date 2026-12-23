const { AGENT_THEME_PRESETS, ALLOWED_THEMES } = require("./agentThemePresets");
const { normalizeThemeTokenOverrides } = require("./themeColorValidation");

/** Default static-export palette (matches legacy renderCss hard-coded colors). */
const LEGACY_EXPORT_PALETTE = Object.freeze({
  page: "#f9fafb",
  text: "#111827",
  muted: "#4b5563",
  accent: "#dbeafe",
  accentStrong: "#e5e7eb",
  border: "#e5e7eb",
  panel: "#ffffff",
});

function presetToExportVars(preset) {
  return {
    bg: preset.page,
    text: preset.text,
    muted: preset.muted,
    accent: preset.accent,
    border: preset.border,
    surface: preset.panel,
    pillBg: preset.accentStrong || "#e5e7eb",
    pillText: preset.text,
  };
}

function legacyPaletteToExportVars() {
  return {
    bg: LEGACY_EXPORT_PALETTE.page,
    text: LEGACY_EXPORT_PALETTE.text,
    muted: LEGACY_EXPORT_PALETTE.muted,
    accent: LEGACY_EXPORT_PALETTE.accent,
    border: LEGACY_EXPORT_PALETTE.border,
    surface: LEGACY_EXPORT_PALETTE.panel,
    pillBg: "#e5e7eb",
    pillText: "#1f2937",
  };
}

function mergePresetWithTokens(basePreset, overrides) {
  return { ...basePreset, ...overrides };
}

/**
 * @returns {{ useLegacyCss: true } | { useLegacyCss: false, vars: Record<string,string>, resolvedThemeId: string|null }}
 */
function resolveExportTheme(themeId, themeTokens) {
  const overrides = normalizeThemeTokenOverrides(themeTokens);
  const cleanedId =
    typeof themeId === "string" ? themeId.trim().toLowerCase() : "";
  const knownPreset =
    cleanedId && ALLOWED_THEMES.includes(cleanedId)
      ? AGENT_THEME_PRESETS[cleanedId]
      : null;

  if (knownPreset) {
    const merged = mergePresetWithTokens(knownPreset, overrides);
    return {
      useLegacyCss: false,
      resolvedThemeId: cleanedId,
      vars: presetToExportVars(merged),
    };
  }

  if (Object.keys(overrides).length === 0) {
    return { useLegacyCss: true, resolvedThemeId: null };
  }

  const merged = mergePresetWithTokens(LEGACY_EXPORT_PALETTE, overrides);
  return {
    useLegacyCss: false,
    resolvedThemeId: null,
    vars: presetToExportVars(merged),
  };
}

function exportThemeIdForHtml(themeId) {
  const cleaned =
    typeof themeId === "string" ? themeId.trim().toLowerCase() : "";
  return ALLOWED_THEMES.includes(cleaned) ? cleaned : null;
}

module.exports = {
  LEGACY_EXPORT_PALETTE,
  resolveExportTheme,
  exportThemeIdForHtml,
  legacyPaletteToExportVars,
};