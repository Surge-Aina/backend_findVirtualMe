const { text, wrapSection } = require("./helpers");

function seriesRows(chartData) {
  if (!chartData || typeof chartData !== "object") return [];
  return Object.entries(chartData).filter(
    ([key, value]) =>
      key !== "xLabels" &&
      key !== "hiddenPoints" &&
      Array.isArray(value) &&
      value.length
  );
}

function renderDashboardChart(data) {
  const safe = data && typeof data === "object" ? data : {};
  const title = safe.chartTitle || safe.sectionTitle || "Chart";
  let inner = `<h2>${text(title)}</h2>`;

  const axisParts = [];
  if (safe.xAxisLabel) axisParts.push(safe.xAxisLabel);
  if (safe.yAxisLabel) axisParts.push(safe.yAxisLabel);
  if (axisParts.length) {
    inner += `<p class="fvm-axis-labels">${text(axisParts.join(" · "))}</p>`;
  }

  const chartData = safe.data && typeof safe.data === "object" ? safe.data : {};
  const xLabels = Array.isArray(chartData.xLabels) ? chartData.xLabels : [];
  const series = seriesRows(chartData);
  const categories = Array.isArray(safe.categories) ? safe.categories : [];
  const categoryData = Array.isArray(safe.categoryData) ? safe.categoryData : [];

  if (!series.length && !categories.length) {
    inner += `<p class="fvm-empty">${text("No chart data available.")}</p>`;
    return wrapSection("fvm-dashboard-chart", inner);
  }

  if (series.length) {
    inner += `<table class="fvm-chart-table"><thead><tr><th>${text("Series")}</th>`;
    const colCount = xLabels.length || Math.max(...series.map(([, vals]) => vals.length), 0);
    const labels =
      xLabels.length > 0
        ? xLabels
        : Array.from({ length: colCount }, (_v, i) => `Point ${i + 1}`);
    for (const label of labels) {
      inner += `<th>${text(label)}</th>`;
    }
    inner += `</tr></thead><tbody>`;
    for (const [name, values] of series) {
      inner += `<tr><td>${text(name)}</td>`;
      for (let i = 0; i < labels.length; i += 1) {
        const cell = values[i];
        inner += `<td>${text(cell === undefined || cell === null ? "" : String(cell))}</td>`;
      }
      inner += `</tr>`;
    }
    inner += `</tbody></table>`;
  }

  if (categories.length) {
    inner += `<table class="fvm-chart-categories"><thead><tr><th>${text(
      "Category"
    )}</th><th>${text("Value")}</th></tr></thead><tbody>`;
    categories.forEach((label, index) => {
      const value = categoryData[index];
      inner += `<tr><td>${text(label)}</td><td>${text(
        value === undefined || value === null ? "" : String(value)
      )}</td></tr>`;
    });
    inner += `</tbody></table>`;
  }

  return wrapSection("fvm-dashboard-chart", inner);
}

module.exports = { renderDashboardChart };