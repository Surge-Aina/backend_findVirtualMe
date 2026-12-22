const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderVoucherOffer(data) {
  const heading = data.sectionTitle || data.title || "Special offer";
  let inner = `<h2>${text(heading)}</h2>`;
  if (data.description) inner += `<p>${text(data.description)}</p>`;
  const code = data.code || data.discount || data.promoCode || "";
  if (code) inner += `<p class="fvm-voucher-code">Code: <strong>${text(code)}</strong></p>`;
  if (data.expiresAt || data.terms) {
    if (data.expiresAt) inner += `<p>Expires: ${text(data.expiresAt)}</p>`;
    if (data.terms) inner += `<p class="fvm-terms">${text(data.terms)}</p>`;
  }
  const ctaUrl = optionalHref(data.ctaUrl || data.url);
  if (ctaUrl) {
    const label = data.cta || data.ctaLabel || "Learn more";
    inner += `<p><a class="fvm-cta" href="${attr(ctaUrl)}">${text(label)}</a></p>`;
  }
  return wrapSection("fvm-voucher-offer", inner);
}

module.exports = { renderVoucherOffer };