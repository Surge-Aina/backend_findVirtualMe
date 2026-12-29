const { scrubPublicSectionData } = require("./publicDataScrub");

const TESTIMONIAL_CONTACT_KEYS = new Set(["email", "phone", "mobile", "contactemail", "contactphone"]);
const TESTIMONIAL_MODERATION_KEYS = new Set(["approved", "pending", "isapproved"]);

function isPublicTestimonialApproved(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  if (entry.approved === false) return false;
  if (entry.pending === true) return false;
  if (entry.isApproved === false) return false;
  return true;
}

function scrubPublicTestimonialEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  const out = {};
  for (const [key, val] of Object.entries(entry)) {
    const lower = key.toLowerCase();
    if (TESTIMONIAL_CONTACT_KEYS.has(lower)) continue;
    if (TESTIMONIAL_MODERATION_KEYS.has(lower)) continue;
    out[key] = val;
  }
  return scrubPublicSectionData(out);
}

function publicTestimonialsFromList(list) {
  return (Array.isArray(list) ? list : [])
    .filter(isPublicTestimonialApproved)
    .map(scrubPublicTestimonialEntry);
}

function redactTestimonialsSectionData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const next = { ...data };
  if (Array.isArray(next.items)) {
    next.items = publicTestimonialsFromList(next.items);
  }
  return next;
}

function redactPublicPortfolioDocument(portfolio) {
  if (!portfolio) return portfolio;
  const doc = typeof portfolio.toObject === "function" ? portfolio.toObject() : { ...portfolio };
  if (Array.isArray(doc.testimonials)) {
    doc.testimonials = publicTestimonialsFromList(doc.testimonials);
  }
  if (Array.isArray(doc.sections)) {
    doc.sections = doc.sections.map((section) => {
      if (!section || section.type !== "testimonials") return section;
      const plain = typeof section.toObject === "function" ? section.toObject() : { ...section };
      return {
        ...plain,
        data: redactTestimonialsSectionData(plain.data || {}),
      };
    });
  }
  return doc;
}

module.exports = {
  isPublicTestimonialApproved,
  scrubPublicTestimonialEntry,
  publicTestimonialsFromList,
  redactTestimonialsSectionData,
  redactPublicPortfolioDocument,
};