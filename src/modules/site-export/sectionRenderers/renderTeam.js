const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderTeam(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || "Team")}</h2>`;
  if (data.sectionIntro) inner += `<p class="fvm-lead">${text(data.sectionIntro)}</p>`;
  inner += `<div class="fvm-team">`;
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const name = item.name || "";
    if (!String(name).trim()) continue;
    inner += `<article class="fvm-team-member">`;
    const image = optionalHref(item.imageUrl || item.image);
    if (image) {
      inner += `<img class="fvm-profile" src="${attr(image)}" alt="${attr(name)}" />`;
    }
    inner += `<h3>${text(name)}</h3>`;
    if (item.role) inner += `<p class="fvm-subtitle">${text(item.role)}</p>`;
    if (item.bio) inner += `<p>${text(item.bio)}</p>`;
    const profile = optionalHref(item.profileUrl);
    if (profile) inner += `<p><a href="${attr(profile)}">Profile</a></p>`;
    inner += "</article>";
  }
  inner += "</div>";
  return wrapSection("fvm-team", inner);
}

module.exports = { renderTeam };