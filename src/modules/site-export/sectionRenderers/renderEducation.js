const { text, wrapSection } = require("./helpers");
const { formatDateRange } = require("./renderExperience");

function degreeLines(item) {
  const lines = [];
  if (Array.isArray(item.degrees)) {
    for (const d of item.degrees) {
      if (d && String(d).trim()) lines.push(String(d).trim());
    }
  }
  if (item.degree && String(item.degree).trim()) {
    lines.unshift(String(item.degree).trim());
  }
  return lines;
}

function renderEducation(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || "Education")}</h2>`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const school = item.school || item.institution || "";
    if (!String(school).trim() && !degreeLines(item).length) continue;
    inner += `<article class="fvm-timeline-item">`;
    if (school) inner += `<h3>${text(school)}</h3>`;
    const degrees = degreeLines(item);
    for (const degree of degrees) {
      inner += `<p class="fvm-subtitle">${text(degree)}</p>`;
    }
    const fieldOfStudy = item.fieldOfStudy || item.field || "";
    if (String(fieldOfStudy).trim()) inner += `<p>${text(fieldOfStudy)}</p>`;
    const range = formatDateRange(item.startDate, item.endDate);
    if (range) inner += `<p class="fvm-meta">${text(range)}</p>`;
    if (item.gpa) inner += `<p class="fvm-meta">GPA: ${text(item.gpa)}</p>`;
    if (item.description) inner += `<p>${text(item.description)}</p>`;
    const awards = Array.isArray(item.awards)
      ? item.awards.filter((a) => a && String(a).trim())
      : [];
    if (awards.length) {
      inner += "<ul class=\"fvm-list\">";
      for (const award of awards) {
        inner += `<li>${text(award)}</li>`;
      }
      inner += "</ul>";
    }
    inner += "</article>";
  }
  return wrapSection("fvm-education", inner);
}

module.exports = { renderEducation };