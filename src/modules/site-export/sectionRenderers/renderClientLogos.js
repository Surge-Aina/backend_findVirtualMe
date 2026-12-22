const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderClientLogos(data) {
  let inner = `<h2>${text(data.sectionTitle || "Trusted by")}</h2>`;
  if (data.sectionIntro) inner += `<p class="fvm-lead">${text(data.sectionIntro)}</p>`;
  const items = Array.isArray(data.items) ? data.items : [];
  inner += `<ul class="fvm-client-logos">`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const name = item.name || "Partner";
    inner += `<li class="fvm-logo-item">`;
    const logo = optionalHref(item.logoUrl || item.logo);
    const link = optionalHref(item.url);
    if (logo) {
      const img = `<img src="${attr(logo)}" alt="${attr(name)}" loading="lazy" />`;
      if (link) inner += `<a href="${attr(link)}">${img}</a>`;
      else inner += img;
    } else if (link) {
      inner += `<a href="${attr(link)}">${text(name)}</a>`;
    } else {
      inner += `<span>${text(name)}</span>`;
    }
    inner += `</li>`;
  }
  inner += `</ul>`;
  return wrapSection("fvm-client-logos", inner);
}

module.exports = { renderClientLogos };