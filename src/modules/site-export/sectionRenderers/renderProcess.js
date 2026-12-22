const { text, wrapSection } = require("./helpers");

function renderProcess(data) {
  let inner = `<h2>${text(data.sectionTitle || "Our process")}</h2>`;
  const steps = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.steps)
      ? data.steps
      : [];
  inner += `<ol class="fvm-process">`;
  steps.forEach((step, index) => {
    if (!step || typeof step !== "object") return;
    const stepTitle = step.title || step.name || `Step ${index + 1}`;
    inner += `<li><strong>${text(stepTitle)}</strong>`;
    if (step.description) inner += `<p>${text(step.description)}</p>`;
    inner += `</li>`;
  });
  inner += `</ol>`;
  return wrapSection("fvm-process", inner);
}

module.exports = { renderProcess };