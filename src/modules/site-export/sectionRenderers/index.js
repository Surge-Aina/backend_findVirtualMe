const { text, attr, optionalHref, wrapSection, setActiveSectionWrapId } = require("./helpers");
const { isCodeExportNavEnabled } = require("../../../shared/config/codeExportNav");
const {
  isCodeExportContentDetailsEnabled,
} = require("../../../shared/config/codeExportContentDetails");
const { renderSkills } = require("./renderSkills");
const { renderExperience } = require("./renderExperience");
const { renderEducation } = require("./renderEducation");
const { renderProjects } = require("./renderProjects");
const { renderTeam } = require("./renderTeam");
const { renderStats } = require("./renderStats");
const { renderVideoEmbed } = require("./renderVideoEmbed");
const { renderBookingRequest } = require("./renderBookingRequest");
const { renderClientLogos } = require("./renderClientLogos");
const { renderCertifications } = require("./renderCertifications");
const { renderCaseStudy } = require("./renderCaseStudy");
const { renderProcess } = require("./renderProcess");
const { renderLanguages } = require("./renderLanguages");
const { renderQrCode } = require("./renderQrCode");
const { renderVoucherOffer } = require("./renderVoucherOffer");
const { renderSeo } = require("./renderSeo");
const { renderAccount } = require("./renderAccount");
const { renderDashboardChart } = require("./renderDashboardChart");
const { renderDashboardTable } = require("./renderDashboardTable");

function renderHeroBaseline(data) {
  const title = data.practiceName || data.headline || data.title || "Welcome";
  const subtitle = data.tagline || data.description || "";
  let inner = `<header class="fvm-hero"><h1>${text(title)}</h1>`;
  if (subtitle) inner += `<p class="fvm-lead">${text(subtitle)}</p>`;
  inner += "</header>";
  return wrapSection("fvm-hero-block", inner);
}

function renderHeroDetailed(data) {
  const title = data.practiceName || data.headline || data.title || "Welcome";
  const subtitle =
    data.subtitle || data.tagline || data.description || "";
  const heroImg = optionalHref(data.imageUrl);
  let inner = `<header class="fvm-hero">`;
  if (heroImg) {
    inner += `<img class="fvm-hero-image" src="${attr(heroImg)}" alt="${attr(title)}" />`;
  }
  inner += `<h1>${text(title)}</h1>`;
  if (subtitle) inner += `<p class="fvm-lead">${text(subtitle)}</p>`;
  const primaryUrl = optionalHref(data.primaryButtonUrl || data.ctaUrl);
  const secondaryUrl = optionalHref(data.secondaryButtonUrl);
  const primaryLabel = data.primaryButtonText || data.ctaText;
  const secondaryLabel = data.secondaryButtonText;
  if (primaryUrl && primaryLabel) {
    inner += `<p class="fvm-hero-actions"><a class="fvm-btn-primary" href="${attr(primaryUrl)}">${text(primaryLabel)}</a>`;
    if (secondaryUrl && secondaryLabel) {
      inner += ` <a class="fvm-btn-secondary" href="${attr(secondaryUrl)}">${text(secondaryLabel)}</a>`;
    }
    inner += "</p>";
  } else if (secondaryUrl && secondaryLabel) {
    inner += `<p class="fvm-hero-actions"><a class="fvm-btn-secondary" href="${attr(secondaryUrl)}">${text(secondaryLabel)}</a></p>`;
  }
  inner += "</header>";
  return wrapSection("fvm-hero-block", inner);
}

function renderHero(data) {
  return isCodeExportContentDetailsEnabled()
    ? renderHeroDetailed(data)
    : renderHeroBaseline(data);
}

function renderSummaryBaseline(data) {
  const name = data.name || data.title || "About";
  let inner = `<h2>${text(name)}</h2>`;
  if (data.title && data.name) inner += `<p class="fvm-subtitle">${text(data.title)}</p>`;
  const body = data.bio || data.summary || "";
  if (body) inner += `<p>${text(body)}</p>`;
  const img = optionalHref(data.profileImage);
  if (img) inner = `<img class="fvm-profile" src="${attr(img)}" alt="" />${inner}`;
  return wrapSection("fvm-about", inner);
}

function renderSummaryDetailed(data) {
  const name = data.name || data.title || "About";
  let inner = `<h2>${text(name)}</h2>`;
  if (data.title && data.name) inner += `<p class="fvm-subtitle">${text(data.title)}</p>`;
  const body = data.bio || data.summary || "";
  if (body) inner += `<p>${text(body)}</p>`;
  const resume = optionalHref(data.resumeUrl);
  if (resume) inner += `<p><a href="${attr(resume)}">Resume</a></p>`;
  const img = optionalHref(data.profileImage);
  if (img) inner = `<img class="fvm-profile" src="${attr(img)}" alt="${attr(name)}" />${inner}`;
  return wrapSection("fvm-about", inner);
}

function renderSummary(data) {
  return isCodeExportContentDetailsEnabled()
    ? renderSummaryDetailed(data)
    : renderSummaryBaseline(data);
}

function renderServices(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.title || data.sectionTitle || "Services")}</h2><ul class="fvm-list">`;
  for (const item of items) {
    inner += `<li><strong>${text(item.title)}</strong>`;
    if (item.description) inner += `<p>${text(item.description)}</p>`;
    inner += "</li>";
  }
  inner += "</ul>";
  return wrapSection("fvm-services", inner);
}

function renderGalleryBaseline(data) {
  const images = [];
  if (Array.isArray(data.facilityImages)) images.push(...data.facilityImages);
  if (Array.isArray(data.images)) images.push(...data.images);
  let inner = `<h2>${text(data.sectionTitle || "Gallery")}</h2><div class="fvm-gallery">`;
  for (const img of images) {
    const src = optionalHref(typeof img === "string" ? img : img?.url || img?.src);
    if (src) inner += `<img src="${attr(src)}" alt="" />`;
  }
  inner += "</div>";
  return wrapSection("fvm-gallery", inner);
}

function renderGalleryDetailed(data) {
  const images = [];
  if (Array.isArray(data.facilityImages)) images.push(...data.facilityImages);
  if (Array.isArray(data.images)) images.push(...data.images);
  let inner = `<h2>${text(data.sectionTitle || "Gallery")}</h2><div class="fvm-gallery">`;
  for (const img of images) {
    const record = typeof img === "string" ? { url: img } : img || {};
    const src = optionalHref(record.url || record.src || (typeof img === "string" ? img : null));
    if (!src) continue;
    const altText = record.caption || record.alt || "";
    inner += `<figure><img src="${attr(src)}" alt="${attr(altText)}" />`;
    if (record.caption) inner += `<figcaption>${text(record.caption)}</figcaption>`;
    inner += "</figure>";
  }
  inner += "</div>";
  return wrapSection("fvm-gallery", inner);
}

function renderGallery(data) {
  return isCodeExportContentDetailsEnabled()
    ? renderGalleryDetailed(data)
    : renderGalleryBaseline(data);
}

function renderTestimonials(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || data.title || "Testimonials")}</h2>`;
  for (const item of items) {
    inner += `<blockquote><p>${text(item.quote || item.text)}</p>`;
    if (item.name || item.author) inner += `<cite>${text(item.name || item.author)}</cite>`;
    inner += "</blockquote>";
  }
  return wrapSection("fvm-testimonials", inner);
}

function renderFaq(data) {
  const items = Array.isArray(data.items) ? data.items : [];
  let inner = `<h2>${text(data.sectionTitle || "FAQ")}</h2><dl class="fvm-faq">`;
  for (const item of items) {
    inner += `<dt>${text(item.question)}</dt><dd>${text(item.answer)}</dd>`;
  }
  inner += "</dl>";
  return wrapSection("fvm-faq", inner);
}

function renderBlog(data) {
  const posts = Array.isArray(data.posts) ? data.posts : [];
  let inner = `<h2>${text(data.sectionTitle || "Blog")}</h2>`;
  for (const post of posts) {
    inner += `<article class="fvm-post">`;
    const img = optionalHref(post.image);
    if (img) inner += `<img src="${attr(img)}" alt="${attr(post.title || "")}" />`;
    inner += `<h3>${text(post.title)}</h3>`;
    if (post.excerpt) inner += `<p>${text(post.excerpt)}</p>`;
    const link = optionalHref(post.url);
    if (link) inner += `<p><a href="${attr(link)}">Read more</a></p>`;
    inner += "</article>";
  }
  return wrapSection("fvm-blog", inner);
}

function renderSocialLinks(data) {
  const links = data.links && typeof data.links === "object" ? data.links : {};
  let inner = `<h2>${text(data.title || "Connect")}</h2><ul class="fvm-social">`;
  for (const [key, raw] of Object.entries(links)) {
    const href = optionalHref(raw);
    if (href) inner += `<li><a href="${attr(href)}">${text(key)}</a></li>`;
  }
  inner += "</ul>";
  return wrapSection("fvm-social", inner);
}

function renderHours(data) {
  const rows = [
    ["Weekdays", data.weekdays],
    ["Saturday", data.saturday],
    ["Sunday", data.sunday],
  ].filter(([, v]) => v);
  let inner = `<h2>${text(data.sectionTitle || "Hours")}</h2><ul class="fvm-hours">`;
  for (const [label, value] of rows) {
    inner += `<li><span>${text(label)}</span> ${text(value)}</li>`;
  }
  inner += "</ul>";
  return wrapSection("fvm-hours", inner);
}

function renderContactBaseline(data) {
  let inner = `<h2>${text(data.sectionTitle || data.buttonText || "Contact")}</h2><div class="fvm-contact">`;
  if (data.phone) inner += `<p>Phone: ${text(data.phone)}</p>`;
  if (data.email) inner += `<p>Email: ${text(data.email)}</p>`;
  if (data.address && typeof data.address === "object") {
    const parts = [data.address.street, data.address.city, data.address.state, data.address.zip].filter(
      Boolean
    );
    if (parts.length) inner += `<p>${text(parts.join(", "))}</p>`;
  }
  const website = optionalHref(data.website);
  if (website) inner += `<p><a href="${attr(website)}">Website</a></p>`;
  inner += "</div>";
  return wrapSection("fvm-contact", inner);
}

function renderContactDetailed(data) {
  let inner = `<h2>${text(data.sectionTitle || data.buttonText || "Contact")}</h2><div class="fvm-contact">`;
  if (data.subtitle) inner += `<p class="fvm-subtitle">${text(data.subtitle)}</p>`;
  if (data.phone) inner += `<p>Phone: ${text(data.phone)}</p>`;
  if (data.email) inner += `<p>Email: ${text(data.email)}</p>`;
  if (typeof data.address === "string" && data.address.trim()) {
    inner += `<p>${text(data.address)}</p>`;
  } else if (data.address && typeof data.address === "object") {
    const parts = [data.address.street, data.address.city, data.address.state, data.address.zip].filter(
      Boolean
    );
    if (parts.length) inner += `<p>${text(parts.join(", "))}</p>`;
  }
  if (data.location) inner += `<p>${text(data.location)}</p>`;
  if (data.hours) inner += `<p>Hours: ${text(data.hours)}</p>`;
  if (data.note) inner += `<p>${text(data.note)}</p>`;
  const website = optionalHref(data.website);
  if (website) inner += `<p><a href="${attr(website)}">Website</a></p>`;
  inner += "</div>";
  return wrapSection("fvm-contact", inner);
}

function renderContact(data) {
  return isCodeExportContentDetailsEnabled()
    ? renderContactDetailed(data)
    : renderContactBaseline(data);
}

function renderFallback(type, data) {
  const label = type || "section";
  const snippet =
    data && typeof data === "object"
      ? Object.values(data)
          .filter((v) => typeof v === "string" && v.trim())
          .slice(0, 2)
          .join(" — ")
      : "";
  let inner = `<h2>${text(label)}</h2>`;
  if (snippet) inner += `<p>${text(snippet)}</p>`;
  return wrapSection("fvm-fallback", inner);
}

const RENDERERS = Object.freeze({
  hero: renderHero,
  summary: renderSummary,
  about: renderSummary,
  services: renderServices,
  gallery: renderGallery,
  testimonials: renderTestimonials,
  faq: renderFaq,
  blog: renderBlog,
  socialLinks: renderSocialLinks,
  hours: renderHours,
  contact: renderContact,
  skills: renderSkills,
  experience: renderExperience,
  education: renderEducation,
  projects: renderProjects,
  team: renderTeam,
  stats: renderStats,
  videoEmbed: renderVideoEmbed,
  bookingRequest: renderBookingRequest,
  clientLogos: renderClientLogos,
  certifications: renderCertifications,
  caseStudy: renderCaseStudy,
  process: renderProcess,
  languages: renderLanguages,
  qrCode: renderQrCode,
  voucherOffer: renderVoucherOffer,
  seo: renderSeo,
  account: renderAccount,
  dashboardChart: renderDashboardChart,
  dashboardTable: renderDashboardTable,
});

function humanizeSectionType(type) {
  const raw = String(type || "section");
  return raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function sectionNavLabel(section) {
  const data = section.data && typeof section.data === "object" ? section.data : {};
  const candidates = [
    data.title,
    data.sectionTitle,
    data.practiceName,
    data.headline,
    data.name,
    data.buttonText,
  ];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return humanizeSectionType(section.type);
}

function renderSection(section, options = {}) {
  if (!section || section.visible === false) return "";
  const { sectionId } = options;
  setActiveSectionWrapId(sectionId || null);
  try {
    const type = section.type;
    const data = section.data && typeof section.data === "object" ? section.data : {};
    const fn = RENDERERS[type];
    if (fn) return fn(data);
    return renderFallback(type, data);
  } finally {
    setActiveSectionWrapId(null);
  }
}

function renderExportBody(sections, { navEnabled = isCodeExportNavEnabled() } = {}) {
  let index = 0;
  const parts = [];
  const navItems = [];

  for (const section of sections) {
    let sectionId = null;
    if (navEnabled) {
      index += 1;
      sectionId = `section-${index}`;
    }
    const html = renderSection(section, { sectionId: navEnabled ? sectionId : null });
    if (!html) {
      if (navEnabled) index -= 1;
      continue;
    }
    if (navEnabled) {
      navItems.push({ id: sectionId, label: sectionNavLabel(section) });
    }
    parts.push(html);
  }

  return { body: parts.join("\n"), navItems };
}

module.exports = {
  renderSection,
  renderExportBody,
  sectionNavLabel,
  humanizeSectionType,
  RENDERERS,
};