const { escapeHtml } = require("./escape");
const { renderSection } = require("./sectionRenderers");
const {
  buildSeoHeadExtra,
  seoDocumentTitle,
} = require("./sectionRenderers/renderSeo");

function renderHtml({ title, sections }) {
  const ordered = [...(sections || [])]
    .filter((s) => s && s.visible !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const seoSection = ordered.find((s) => s.type === "seo");
  const seoData =
    seoSection?.data && typeof seoSection.data === "object" ? seoSection.data : null;
  const resolvedTitle = seoData ? seoDocumentTitle(seoData, title || "Site") : title || "Site";
  const pageTitle = escapeHtml(resolvedTitle);
  const seoHeadExtra = seoData ? buildSeoHeadExtra(seoData) : "";

  const body = ordered.map((section) => renderSection(section)).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${pageTitle}</title>
${seoHeadExtra}  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main>
${body}
  </main>
</body>
</html>
`;
}

module.exports = {
  renderHtml,
};