const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderQrCode(data) {
  const heading = data.sectionTitle || data.title || "Scan to visit";
  let inner = `<h2>${text(heading)}</h2>`;
  const caption = data.caption || data.label || data.description || "";
  if (caption) inner += `<p>${text(caption)}</p>`;
  const target = optionalHref(data.target);
  if (target) {
    inner += `<p class="fvm-qr-target"><a href="${attr(target)}">${text(target)}</a></p>`;
  }
  if (data.size) inner += `<p class="fvm-qr-size">QR size: ${text(String(data.size))}px</p>`;
  return wrapSection("fvm-qr-code", inner);
}

module.exports = { renderQrCode };