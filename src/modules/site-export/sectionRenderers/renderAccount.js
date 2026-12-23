const { text, wrapSection } = require("./helpers");

/** Static placeholder only — no sign-in or customer account fields in exports. */
function renderAccount(data) {
  const safe = data && typeof data === "object" ? data : {};
  const title =
    typeof safe.title === "string" && safe.title.trim()
      ? safe.title
      : typeof safe.sectionTitle === "string" && safe.sectionTitle.trim()
        ? safe.sectionTitle
        : "Account";

  let inner = `<h2>${text(title)}</h2>`;
  inner += `<p class="fvm-note">${text(
    "Sign-in and private account features are not included in this static site export."
  )}</p>`;

  if (typeof safe.subtitle === "string" && safe.subtitle.trim()) {
    inner += `<p>${text(safe.subtitle.trim())}</p>`;
  }

  return wrapSection("fvm-account", inner);
}

module.exports = { renderAccount };