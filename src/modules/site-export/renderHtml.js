const { escapeHtml, escapeAttr } = require("./escape");
const { renderExportBody } = require("./sectionRenderers");
const {
  buildSeoHeadExtra,
  seoDocumentTitle,
} = require("./sectionRenderers/renderSeo");
const { isCodeExportThemeEnabled } = require("../../shared/config/codeExportTheme");
const { isCodeExportNavEnabled } = require("../../shared/config/codeExportNav");
const { exportThemeIdForHtml } = require("./resolveExportTheme");

function renderHtml({ title, sections, themeId }) {
  const ordered = [...(sections || [])]
    .filter((s) => s && s.visible !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const seoSection = ordered.find((s) => s.type === "seo");
  const seoData =
    seoSection?.data && typeof seoSection.data === "object" ? seoSection.data : null;
  const resolvedTitle = seoData ? seoDocumentTitle(seoData, title || "Site") : title || "Site";
  const pageTitle = escapeHtml(resolvedTitle);
  const seoHeadExtra = seoData ? buildSeoHeadExtra(seoData) : "";

  const navEnabled = isCodeExportNavEnabled();
  const { body, navItems } = renderExportBody(ordered, { navEnabled });

  const safeThemeId = isCodeExportThemeEnabled() ? exportThemeIdForHtml(themeId) : null;
  const htmlThemeAttr = safeThemeId ? ` data-theme="${safeThemeId}"` : "";

  let bodyPrefix = "";
  let mainOpen = "  <main>";
  if (navEnabled) {
    bodyPrefix = `  <a class="fvm-skip" href="#main">Skip to content</a>\n`;
    if (navItems.length) {
      const links = navItems
        .map((item) => `    <a href="#${escapeAttr(item.id)}">${escapeHtml(item.label)}</a>`)
        .join("\n");
      bodyPrefix += `  <nav class="fvm-nav" aria-label="Page sections">\n${links}\n  </nav>\n`;
    }
    mainOpen = '  <main id="main">';
  }

  return `<!DOCTYPE html>
<html lang="en"${htmlThemeAttr}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${pageTitle}</title>
${seoHeadExtra}  <link rel="stylesheet" href="styles.css">
</head>
<body>
${bodyPrefix}${mainOpen}
${body}
  </main>
</body>
</html>
`;
}

module.exports = {
  renderHtml,
};