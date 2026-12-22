const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderProjects(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || "Projects")}</h2>`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const name = item.name || item.title || "";
    if (!String(name).trim() && !item.description) continue;
    inner += `<article class="fvm-project">`;
    if (name) inner += `<h3>${text(name)}</h3>`;
    if (item.time) inner += `<p class="fvm-meta">${text(item.time)}</p>`;
    const body = item.description || item.about || "";
    if (body) inner += `<p>${text(body)}</p>`;
    const linkCandidates = [
      ["View project", item.link],
      ["Live demo", item.liveUrl],
      ["View project", item.url],
      ["Repository", item.githubUrl],
    ];
    const seenHrefs = new Set();
    let linkHtml = "";
    for (const [label, raw] of linkCandidates) {
      const href = optionalHref(raw);
      if (!href || seenHrefs.has(href)) continue;
      seenHrefs.add(href);
      linkHtml += `<a href="${attr(href)}">${text(label)}</a> `;
    }
    if (linkHtml) inner += `<p class="fvm-links">${linkHtml.trim()}</p>`;
    inner += "</article>";
  }
  return wrapSection("fvm-projects", inner);
}

module.exports = { renderProjects };