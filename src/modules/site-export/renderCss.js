const { isCodeExportThemeEnabled } = require("../../shared/config/codeExportTheme");
const { isCodeExportNavEnabled } = require("../../shared/config/codeExportNav");
const { resolveExportTheme } = require("./resolveExportTheme");

/** Byte-stable baseline from origin/main — unchanged when theme export flag is off. */
const LEGACY_EXPORT_CSS = `/* FindVirtualMe static export — deterministic baseline styles */
*,
*::before,
*::after {
  box-sizing: border-box;
}
body {
  margin: 0;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.5;
  color: #111827;
  background: #f9fafb;
}
main {
  max-width: 56rem;
  margin: 0 auto;
  padding: 2rem 1.25rem 3rem;
}
.fvm-section {
  background: #fff;
  border-radius: 0.75rem;
  padding: 1.5rem;
  margin-bottom: 1.25rem;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}
.fvm-hero h1 {
  margin: 0 0 0.5rem;
  font-size: 2rem;
}
.fvm-lead {
  margin: 0;
  color: #4b5563;
}
.fvm-list,
.fvm-hours,
.fvm-social {
  padding-left: 1.25rem;
}
.fvm-gallery img,
.fvm-post img,
.fvm-profile {
  max-width: 100%;
  height: auto;
  border-radius: 0.5rem;
}
.fvm-faq dt {
  font-weight: 600;
  margin-top: 0.75rem;
}
.fvm-faq dd {
  margin: 0.25rem 0 0.75rem;
}
blockquote {
  margin: 1rem 0;
  padding-left: 1rem;
  border-left: 3px solid #dbeafe;
}
.fvm-subtitle,
.fvm-meta {
  color: #4b5563;
}
.fvm-subtitle {
  margin: 0.25rem 0;
  font-weight: 600;
}
.fvm-meta {
  margin: 0.25rem 0;
  font-size: 0.9rem;
}
.fvm-timeline-item,
.fvm-project,
.fvm-team-member {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid #e5e7eb;
}
.fvm-timeline-item:first-of-type,
.fvm-project:first-of-type,
.fvm-team-member:first-of-type {
  margin-top: 0.75rem;
  padding-top: 0;
  border-top: 0;
}
.fvm-stats dt {
  font-weight: 600;
  margin-top: 0.5rem;
}
.fvm-stats dd {
  margin: 0.15rem 0 0;
  font-size: 1.25rem;
}
.fvm-stat-desc {
  font-size: 0.9rem;
  color: #4b5563;
}
.fvm-team {
  display: grid;
  gap: 1rem;
}
.fvm-links a {
  margin-right: 0.75rem;
}
.fvm-project-image {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0.5rem 0;
  border-radius: 0.5rem;
}
.fvm-tech-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin: 0.75rem 0 0;
}
.fvm-pill {
  display: inline-block;
  padding: 0.2rem 0.55rem;
  border-radius: 9999px;
  background: #e5e7eb;
  color: #1f2937;
  font-size: 0.85rem;
  line-height: 1.3;
}
`;

const NAV_EXPORT_CSS = `
.fvm-skip {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.fvm-skip:focus,
.fvm-skip:focus-visible {
  position: fixed;
  top: 0.75rem;
  left: 0.75rem;
  z-index: 10000;
  width: auto;
  height: auto;
  margin: 0;
  padding: 0.5rem 0.75rem;
  overflow: visible;
  clip: auto;
  white-space: normal;
  background: var(--surface, #fff);
  color: var(--text, #111827);
  border: 2px solid var(--accent, #2563eb);
  border-radius: 0.375rem;
  text-decoration: none;
  font-weight: 600;
}
.fvm-nav {
  position: sticky;
  top: 0;
  z-index: 100;
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 0.75rem;
  padding: 0.75rem 1.25rem;
  margin: 0 0 1rem;
  background: var(--surface, #fff);
  border-bottom: 1px solid var(--border, #e5e7eb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}
.fvm-nav a {
  color: var(--accent, #2563eb);
  text-decoration: none;
  font-size: 0.9rem;
  font-weight: 500;
}
.fvm-nav a:hover,
.fvm-nav a:focus-visible {
  text-decoration: underline;
}
@media (max-width: 640px) {
  .fvm-nav {
    padding: 0.5rem 1rem;
    gap: 0.35rem 0.5rem;
  }
  .fvm-nav a {
    font-size: 0.85rem;
  }
}
@media print {
  .fvm-nav,
  .fvm-skip {
    display: none;
  }
}
`;

function themedCss(vars) {
  let css = LEGACY_EXPORT_CSS;
  css = css.replace("color: #111827;", "color: var(--text);");
  css = css.replace("background: #f9fafb;", "background: var(--bg);");
  css = css.replace("background: #fff;", "background: var(--surface);");
  css = css.replace(/color: #4b5563;/g, "color: var(--muted);");
  css = css.replace("border-left: 3px solid #dbeafe;", "border-left: 3px solid var(--accent);");
  css = css.replace("border-top: 1px solid #e5e7eb;", "border-top: 1px solid var(--border);");
  css = css.replace("background: #e5e7eb;", "background: var(--pill-bg);");
  css = css.replace("color: #1f2937;", "color: var(--pill-text);");

  const root = `:root {
  --bg: ${vars.bg};
  --text: ${vars.text};
  --muted: ${vars.muted};
  --accent: ${vars.accent};
  --border: ${vars.border};
  --surface: ${vars.surface};
  --pill-bg: ${vars.pillBg};
  --pill-text: ${vars.pillText};
}
`;

  return `${root}${css}`;
}

function appendNavCss(baseCss) {
  if (!isCodeExportNavEnabled()) return baseCss;
  return `${baseCss}${NAV_EXPORT_CSS}`;
}

function renderCss(options = {}) {
  if (!isCodeExportThemeEnabled()) {
    return appendNavCss(LEGACY_EXPORT_CSS);
  }

  const resolved = resolveExportTheme(options.themeId, options.themeTokens);
  if (resolved.useLegacyCss) {
    return appendNavCss(LEGACY_EXPORT_CSS);
  }

  return appendNavCss(themedCss(resolved.vars));
}

module.exports = {
  renderCss,
  LEGACY_EXPORT_CSS,
  NAV_EXPORT_CSS,
};