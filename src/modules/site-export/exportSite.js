const { isCodeExportRobotsEnabled } = require("../../shared/config/codeExportRobots");
const { renderHtml } = require("./renderHtml");
const { renderCss } = require("./renderCss");
const { renderReadme } = require("./renderReadme");
const { zipStore } = require("./zipStore");

const EXPORT_ROBOTS_TXT = "User-agent: *\nAllow: /\n";

function stripInternalFromData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("_") || key === "owner" || key === "token" || key === "secret") continue;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      out[key] = stripInternalFromData(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function publicExportSections(sections) {
  return (sections || []).map((section) => ({
    type: section.type,
    order: section.order ?? 0,
    visible: section.visible !== false,
    data: stripInternalFromData(
      section.data && typeof section.data === "object" ? section.data : {}
    ),
  }));
}

function mergeSocialLinksIntoSections(sections, socialLinks) {
  if (!socialLinks || typeof socialLinks !== "object") return sections;
  return sections.map((section) => {
    if (section.type !== "socialLinks") return section;
    const data = { ...(section.data || {}) };
    if (!data.links || Object.keys(data.links).length === 0) {
      data.links = { ...socialLinks };
    }
    return { ...section, data };
  });
}

function buildExportZip({ title, slug, sections, socialLinks, themeId, themeTokens }) {
  const enriched = mergeSocialLinksIntoSections(publicExportSections(sections), socialLinks);
  const themeOptions = { themeId, themeTokens };
  // Skip link / section nav chrome is gated by FEATURE_CODE_EXPORT_NAV_ENABLED in renderHtml/renderCss.
  const html = renderHtml({ title, sections: enriched, themeId });
  const css = renderCss(themeOptions);
  const readme = renderReadme({ title });

  const entries = [
    { name: "index.html", data: Buffer.from(html, "utf8") },
    { name: "styles.css", data: Buffer.from(css, "utf8") },
    { name: "README.txt", data: Buffer.from(readme, "utf8") },
  ];

  if (isCodeExportRobotsEnabled()) {
    entries.push({
      name: "robots.txt",
      data: Buffer.from(EXPORT_ROBOTS_TXT, "utf8"),
    });
  }

  return zipStore(entries);
}

function safeExportFilenameSlug(slug, title) {
  const raw = String(slug || title || "site")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return raw || "site";
}

module.exports = {
  buildExportZip,
  publicExportSections,
  safeExportFilenameSlug,
  stripInternalFromData,
};