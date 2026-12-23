const { escapeAttr } = require("../escape");
const { optionalHref } = require("./helpers");

function normalizedKeywords(keywords) {
  if (Array.isArray(keywords)) {
    return keywords
      .map((k) => String(k).trim())
      .filter(Boolean)
      .join(", ");
  }
  if (typeof keywords === "string") return keywords.trim();
  return "";
}

function seoDocumentTitle(data, fallbackTitle) {
  if (!data || typeof data !== "object") return fallbackTitle;
  const raw = data.title || data.metaTitle;
  return raw ? String(raw) : fallbackTitle;
}

/**
 * Head-only SEO contribution (section is not visibly rendered in the body).
 * @returns {string} extra lines inside <head> (escaped), or ""
 */
function buildSeoHeadExtra(data) {
  if (!data || typeof data !== "object") return "";
  const description = data.description || data.metaDescription || "";
  const keywords = normalizedKeywords(data.keywords);
  const robots = data.robots || data.metaRobots || "";
  const canonical = optionalHref(data.canonicalUrl || data.canonical);
  const lines = [];

  if (description) {
    lines.push(`  <meta name="description" content="${escapeAttr(description)}">`);
  }
  if (keywords) {
    lines.push(`  <meta name="keywords" content="${escapeAttr(keywords)}">`);
  }
  if (robots) {
    lines.push(`  <meta name="robots" content="${escapeAttr(robots)}">`);
  }
  if (canonical) {
    lines.push(`  <link rel="canonical" href="${escapeAttr(canonical)}">`);
  }

  const ogTitle = data.ogTitle || data.title || data.metaTitle;
  if (ogTitle) {
    lines.push(`  <meta property="og:title" content="${escapeAttr(ogTitle)}">`);
  }
  if (description) {
    lines.push(`  <meta property="og:description" content="${escapeAttr(description)}">`);
  }
  const ogImage = optionalHref(data.ogImage || data.image);
  if (ogImage) {
    lines.push(`  <meta property="og:image" content="${escapeAttr(ogImage)}">`);
  }

  if (!lines.length) return "";
  return `${lines.join("\n")}\n`;
}

/** SEO is applied in document &lt;head&gt; via buildSeoHeadExtra (not visibly rendered in body). */
function renderSeo() {
  return "";
}

module.exports = {
  renderSeo,
  buildSeoHeadExtra,
  seoDocumentTitle,
};