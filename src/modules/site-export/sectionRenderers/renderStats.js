const { text, wrapSection } = require("./helpers");

const LEGACY_STAT_FIELDS = Object.freeze([
  ["yearsExperience", "Years of experience"],
  ["patientsServed", "Patients served"],
  ["successRate", "Success rate"],
  ["doctorsCount", "Doctors"],
]);

function collectStatsItems(data) {
  const fromItems = Array.isArray(data.items) ? data.items : [];
  if (fromItems.length) {
    return fromItems
      .filter((row) => row && typeof row === "object")
      .map((row) => ({
        label: row.label || "Metric",
        value: row.value != null ? String(row.value) : "",
        suffix: row.suffix != null ? String(row.suffix) : "",
        description: row.description || "",
      }))
      .filter((row) => String(row.value).trim());
  }

  const visibility =
    data.visibility && typeof data.visibility === "object" ? data.visibility : {};
  const rows = [];
  for (const [key, label] of LEGACY_STAT_FIELDS) {
    if (visibility[key] === false) continue;
    const value = data[key];
    if (value === undefined || value === null || !String(value).trim()) continue;
    rows.push({ label, value: String(value).trim(), suffix: "", description: "" });
  }
  return rows;
}

function renderStats(data) {
  const title = data.sectionTitle || "Statistics";
  let inner = `<h2>${text(title)}</h2>`;
  if (data.showStatsSection === false) {
    return wrapSection("fvm-stats", inner);
  }
  const rows = collectStatsItems(data);
  inner += `<dl class="fvm-stats">`;
  for (const row of rows) {
    const displayValue = `${row.value}${row.suffix || ""}`;
    inner += `<dt>${text(row.label)}</dt><dd>${text(displayValue)}</dd>`;
    if (row.description) inner += `<dd class="fvm-stat-desc">${text(row.description)}</dd>`;
  }
  inner += "</dl>";
  return wrapSection("fvm-stats", inner);
}

module.exports = { renderStats, collectStatsItems };