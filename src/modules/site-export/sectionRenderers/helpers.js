const { escapeHtml, escapeAttr } = require("../escape");
const { sanitizeExportUrl } = require("../sanitizeUrl");

function text(value) {
  return escapeHtml(value);
}

function attr(value) {
  return escapeAttr(value);
}

function optionalHref(href) {
  const safe = sanitizeExportUrl(href);
  return safe || null;
}

function wrapSection(className, inner) {
  return `<section class="fvm-section ${className}">\n${inner}\n</section>`;
}

module.exports = {
  text,
  attr,
  optionalHref,
  wrapSection,
};