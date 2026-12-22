const { text, wrapSection } = require("./helpers");

function renderSkills(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || "Skills")}</h2><ul class="fvm-list fvm-skills">`;
  for (const raw of items) {
    if (typeof raw === "string") {
      const skill = raw.trim();
      if (skill) inner += `<li>${text(skill)}</li>`;
      continue;
    }
    if (!raw || typeof raw !== "object") continue;
    const name = raw.name || raw.title || "";
    if (!String(name).trim()) continue;
    inner += `<li><strong>${text(name)}</strong>`;
    const meta = [raw.category, raw.level].filter((v) => v && String(v).trim());
    if (meta.length) inner += ` <span class="fvm-meta">${text(meta.join(" · "))}</span>`;
    inner += "</li>";
  }
  inner += "</ul>";
  return wrapSection("fvm-skills", inner);
}

module.exports = { renderSkills };