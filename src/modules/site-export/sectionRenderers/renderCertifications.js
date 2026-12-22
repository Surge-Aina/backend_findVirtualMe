const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderCertifications(data) {
  let inner = `<h2>${text(data.sectionTitle || "Certifications")}</h2>`;
  const items = Array.isArray(data.items) ? data.items : [];
  inner += `<ul class="fvm-certifications">`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    inner += `<li class="fvm-cert">`;
    if (item.name) inner += `<h3>${text(item.name)}</h3>`;
    if (item.issuer) inner += `<p class="fvm-subtitle">${text(item.issuer)}</p>`;
    if (item.credentialId) inner += `<p>ID: ${text(item.credentialId)}</p>`;
    if (item.earnedDate) inner += `<p>Earned: ${text(item.earnedDate)}</p>`;
    if (item.expiresDate) inner += `<p>Expires: ${text(item.expiresDate)}</p>`;
    const link = optionalHref(item.url);
    if (link) inner += `<p><a href="${attr(link)}">Credential</a></p>`;
    inner += `</li>`;
  }
  inner += `</ul>`;
  return wrapSection("fvm-certifications", inner);
}

module.exports = { renderCertifications };