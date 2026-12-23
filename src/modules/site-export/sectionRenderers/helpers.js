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

let activeSectionWrapId = null;

function setActiveSectionWrapId(id) {
  activeSectionWrapId = id || null;
}

function wrapSection(className, inner, id) {
  const resolvedId = id !== undefined && id !== null ? id : activeSectionWrapId;
  const idAttr =
    resolvedId !== undefined && resolvedId !== null && String(resolvedId).length
      ? ` id="${attr(resolvedId)}"`
      : "";
  return `<section class="fvm-section ${className}"${idAttr}>\n${inner}\n</section>`;
}

module.exports = {
  text,
  attr,
  optionalHref,
  wrapSection,
  setActiveSectionWrapId,
};