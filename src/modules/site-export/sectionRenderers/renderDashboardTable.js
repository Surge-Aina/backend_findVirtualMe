const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderDashboardTable(data) {
  const safe = data && typeof data === "object" ? data : {};
  const title = safe.tableTitle || safe.sectionTitle || "Table";
  const rows = Array.isArray(safe.tableData) ? safe.tableData : [];

  let inner = `<h2>${text(title)}</h2>`;
  if (!rows.length) {
    inner += `<p class="fvm-empty">${text("No table data available.")}</p>`;
    return wrapSection("fvm-dashboard-table", inner);
  }

  inner += `<table class="fvm-dashboard-table"><thead><tr>`;
  inner += `<th>${text("Name")}</th><th>${text("Value")}</th><th>${text("%")}</th><th>${text(
    "Link"
  )}</th>`;
  inner += `</tr></thead><tbody>`;

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const link = optionalHref(row.link);
    inner += `<tr>`;
    inner += `<td>${text(row.name ?? "")}</td>`;
    inner += `<td>${text(row.value === undefined || row.value === null ? "" : String(row.value))}</td>`;
    inner += `<td>${text(
      row.percentage === undefined || row.percentage === null ? "" : String(row.percentage)
    )}</td>`;
    if (link) {
      inner += `<td><a href="${attr(link)}">${text(row.buttonText || "Open")}</a></td>`;
    } else {
      inner += `<td></td>`;
    }
    inner += `</tr>`;
  }

  inner += `</tbody></table>`;
  return wrapSection("fvm-dashboard-table", inner);
}

module.exports = { renderDashboardTable };