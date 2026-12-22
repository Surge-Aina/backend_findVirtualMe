const { text, wrapSection } = require("./helpers");

function renderLanguages(data) {
  let inner = `<h2>${text(data.sectionTitle || "Languages")}</h2>`;
  const items = Array.isArray(data.items) ? data.items : [];
  inner += `<ul class="fvm-languages">`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const name = item.name || item.language;
    if (!name) continue;
    inner += `<li><span class="fvm-lang-name">${text(name)}</span>`;
    if (item.proficiency || item.level) {
      inner += ` <span class="fvm-lang-level">${text(item.proficiency || item.level)}</span>`;
    }
    inner += `</li>`;
  }
  inner += `</ul>`;
  return wrapSection("fvm-languages", inner);
}

module.exports = { renderLanguages };