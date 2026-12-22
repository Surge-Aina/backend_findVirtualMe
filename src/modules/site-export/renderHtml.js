const { escapeHtml } = require("./escape");
const { renderSection } = require("./sectionRenderers");

function renderHtml({ title, sections }) {
  const pageTitle = escapeHtml(title || "Site");
  const ordered = [...(sections || [])]
    .filter((s) => s && s.visible !== false)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const body = ordered.map((section) => renderSection(section)).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${pageTitle}</title>
  <link rel="stylesheet" href="styles.css">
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