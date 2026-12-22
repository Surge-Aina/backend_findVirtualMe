const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderCaseStudy(data) {
  const title = data.title || "Case study";
  let inner = `<article class="fvm-case-study"><h2>${text(title)}</h2>`;
  if (data.client) inner += `<p class="fvm-subtitle">Client: ${text(data.client)}</p>`;
  if (data.industry) inner += `<p class="fvm-subtitle">Industry: ${text(data.industry)}</p>`;
  const summary = data.summary || data.excerpt || "";
  if (summary) inner += `<p class="fvm-lead">${text(summary)}</p>`;
  if (data.challenge) {
    inner += `<h3>Challenge</h3><p>${text(data.challenge)}</p>`;
  }
  if (data.solution) {
    inner += `<h3>Solution</h3><p>${text(data.solution)}</p>`;
  }
  const results = data.results || data.outcome || "";
  if (results) {
    inner += `<h3>Results</h3><p>${text(results)}</p>`;
  }
  const metrics = Array.isArray(data.metrics) ? data.metrics : [];
  if (metrics.length) {
    inner += `<ul class="fvm-list">`;
    for (const metric of metrics) {
      inner += `<li>${text(typeof metric === "string" ? metric : metric?.label || metric?.value)}</li>`;
    }
    inner += `</ul>`;
  }
  const link = optionalHref(data.link || data.url);
  if (link) inner += `<p><a href="${attr(link)}">View case study</a></p>`;
  inner += `</article>`;
  return wrapSection("fvm-case-study", inner);
}

module.exports = { renderCaseStudy };