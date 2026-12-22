const { text, wrapSection } = require("./helpers");

function formatDateRange(startDate, endDate) {
  const start = startDate ? String(startDate).trim() : "";
  const end = endDate ? String(endDate).trim() : "";
  if (start && end) return `${start} – ${end}`;
  if (start) return `${start} – Present`;
  if (end) return end;
  return "";
}

function renderExperience(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || "Experience")}</h2>`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const title = item.title || item.role || "";
    const company = item.company || item.organization || "";
    if (!String(title).trim() && !String(company).trim()) continue;
    inner += `<article class="fvm-timeline-item">`;
    if (title) inner += `<h3>${text(title)}</h3>`;
    if (company) inner += `<p class="fvm-subtitle">${text(company)}</p>`;
    const range = formatDateRange(item.startDate, item.endDate);
    const location = item.location ? String(item.location).trim() : "";
    const meta = [range, location].filter(Boolean).join(" · ");
    if (meta) inner += `<p class="fvm-meta">${text(meta)}</p>`;
    if (item.description) inner += `<p>${text(item.description)}</p>`;
    const achievements = Array.isArray(item.achievements)
      ? item.achievements.filter((a) => a && String(a).trim())
      : [];
    if (achievements.length) {
      inner += "<ul class=\"fvm-list\">";
      for (const ach of achievements) {
        inner += `<li>${text(ach)}</li>`;
      }
      inner += "</ul>";
    }
    inner += "</article>";
  }
  return wrapSection("fvm-experience", inner);
}

module.exports = { renderExperience, formatDateRange };