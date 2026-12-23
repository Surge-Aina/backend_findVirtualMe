const HEX_SHORT = /^#[0-9a-fA-F]{3}$/;
const HEX_LONG = /^#[0-9a-fA-F]{6}$/;
const HEX_LONG_ALPHA = /^#[0-9a-fA-F]{8}$/;
const RGB =
  /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/;
const RGBA =
  /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(0|1|0?\.\d+)\s*\)$/;

const FORBIDDEN_SUBSTRINGS = [
  ";",
  "{",
  "}",
  "url(",
  "\\",
  '"',
  "'",
  "\n",
  "\r",
  "expression(",
  "var(",
];

function channelInRange(n) {
  const v = Number(n);
  return Number.isInteger(v) && v >= 0 && v <= 255;
}

function alphaInRange(a) {
  const v = Number(a);
  return v >= 0 && v <= 1;
}

/**
 * Returns a safe CSS color string or null when the value is not strictly allowed.
 */
function validateCssColor(value) {
  if (value == null || typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;

  const lower = s.toLowerCase();
  for (const bad of FORBIDDEN_SUBSTRINGS) {
    if (lower.includes(bad)) return null;
  }

  if (HEX_SHORT.test(s) || HEX_LONG.test(s) || HEX_LONG_ALPHA.test(s)) {
    return s;
  }

  const rgb = s.match(RGB);
  if (rgb && channelInRange(rgb[1]) && channelInRange(rgb[2]) && channelInRange(rgb[3])) {
    return `rgb(${rgb[1]}, ${rgb[2]}, ${rgb[3]})`;
  }

  const rgba = s.match(RGBA);
  if (
    rgba &&
    channelInRange(rgba[1]) &&
    channelInRange(rgba[2]) &&
    channelInRange(rgba[3]) &&
    alphaInRange(rgba[4])
  ) {
    return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${rgba[4]})`;
  }

  return null;
}

const TOKEN_KEY_MAP = {
  page: "page",
  background: "page",
  text: "text",
  muted: "muted",
  accent: "accent",
  accentStrong: "accentStrong",
  border: "border",
  surface: "panel",
  card: "panel",
  panel: "panel",
};

function normalizeThemeTokenOverrides(themeTokens) {
  if (!themeTokens || typeof themeTokens !== "object" || Array.isArray(themeTokens)) {
    return {};
  }
  const out = {};
  for (const [rawKey, rawValue] of Object.entries(themeTokens)) {
    const key = TOKEN_KEY_MAP[rawKey];
    if (!key || typeof rawValue !== "string") continue;
    const color = validateCssColor(rawValue);
    if (color) out[key] = color;
  }
  return out;
}

module.exports = {
  validateCssColor,
  normalizeThemeTokenOverrides,
};