const { text, attr, optionalHref, wrapSection } = require("./helpers");
const { canonicalExportVideoEmbedUrl } = require("./videoEmbedExport");

function renderVideoEmbed(data) {
  const sectionTitle = data.sectionTitle || "Featured video";
  const title = data.title || "";
  let inner = `<h2>${text(sectionTitle)}</h2>`;
  if (title) inner += `<h3>${text(title)}</h3>`;
  if (data.description) inner += `<p>${text(data.description)}</p>`;

  const embedCanonical = data.embedUrl ? canonicalExportVideoEmbedUrl(data.embedUrl) : null;
  if (embedCanonical) {
    inner += `<div class="fvm-video-embed"><iframe src="${attr(embedCanonical)}" title="${attr(title || sectionTitle)}" sandbox="allow-scripts allow-same-origin allow-presentation" referrerpolicy="strict-origin-when-cross-origin" loading="lazy" allowfullscreen></iframe></div>`;
  } else if (data.embedUrl) {
    const fallbackLink = optionalHref(data.embedUrl);
    if (fallbackLink) {
      inner += `<p><a href="${attr(fallbackLink)}" rel="noopener noreferrer">Watch video</a></p>`;
    }
  }

  const videoSrc = optionalHref(data.videoUrl);
  if (videoSrc) {
    const poster = optionalHref(data.posterImageUrl);
    inner += `<video class="fvm-hosted-video" controls src="${attr(videoSrc)}"`;
    if (poster) inner += ` poster="${attr(poster)}"`;
    inner += "></video>";
  }

  return wrapSection("fvm-video-embed-block", inner);
}

module.exports = { renderVideoEmbed };