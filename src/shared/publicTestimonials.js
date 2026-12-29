const TESTIMONIAL_CONTACT_KEYS = new Set(["email", "phone", "mobile", "contactemail", "contactphone"]);
const TESTIMONIAL_MODERATION_KEYS = new Set(["approved", "pending", "isapproved"]);

/** Lower-case keys permitted on public testimonial payloads (any nesting depth). */
const PUBLIC_TESTIMONIAL_ALLOWED_KEYS = new Set([
  "_id",
  "id",
  "name",
  "role",
  "title",
  "jobtitle",
  "company",
  "organization",
  "text",
  "content",
  "quote",
  "review",
  "message",
  "rating",
  "avatar",
  "image",
  "imageurl",
  "photourl",
  "picture",
  "avatarurl",
  "createdat",
  "updatedat",
  "location",
  "service",
]);

function isPublicTestimonialApproved(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  if (entry.hidden === true || entry.isHidden === true) return false;
  if (entry.approved === false) return false;
  if (entry.pending === true) return false;
  if (entry.isApproved === false) return false;
  return true;
}

function isContactOrModerationKey(key) {
  const lower = String(key).toLowerCase();
  if (TESTIMONIAL_CONTACT_KEYS.has(lower)) return true;
  if (TESTIMONIAL_MODERATION_KEYS.has(lower)) return true;
  if (lower === "contact" || lower === "tel" || lower === "fax") return true;
  if (lower.includes("email") || lower.includes("phone")) return true;
  return false;
}

function isAllowedPublicTestimonialKey(key) {
  if (isContactOrModerationKey(key)) return false;
  return PUBLIC_TESTIMONIAL_ALLOWED_KEYS.has(String(key).toLowerCase());
}

function deepPickPublicTestimonialFields(value, depth = 0) {
  if (depth > 12) return undefined;
  if (value instanceof Date) return value;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }

  const out = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") continue;
    if (!isAllowedPublicTestimonialKey(key)) continue;

    const child = value[key];
    if (child && typeof child === "object" && !Array.isArray(child) && !(child instanceof Date)) {
      const nested = deepPickPublicTestimonialFields(child, depth + 1);
      if (
        nested &&
        typeof nested === "object" &&
        !Array.isArray(nested) &&
        !(nested instanceof Date) &&
        Object.keys(nested).length === 0
      ) {
        continue;
      }
      if (nested !== undefined) out[key] = nested;
    } else if (!Array.isArray(child)) {
      out[key] = child;
    }
  }
  return out;
}

function scrubPublicTestimonialEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
  return deepPickPublicTestimonialFields(entry);
}

function toPlainTestimonial(entry) {
  if (!entry || typeof entry !== "object") return entry;
  return typeof entry.toObject === "function" ? entry.toObject() : { ...entry };
}

function testimonialsMatchForMerge(existing, incoming) {
  if (existing._id != null && incoming._id != null && String(existing._id) === String(incoming._id)) {
    return true;
  }
  const exQuote = existing.quote ?? existing.review;
  const incQuote = incoming.quote ?? incoming.review;
  return existing.name === incoming.name && exQuote === incQuote;
}

function isTestimonialNotPubliclyVisible(entry) {
  return !isPublicTestimonialApproved(entry);
}

/**
 * Owner editors sometimes load testimonial arrays from public routes (missing hidden /
 * unapproved rows and stripped emails). Preserve those rows and contact fields on save.
 */
function mergeTestimonialsPreservingNonPublic(existingTestimonials, incomingTestimonials) {
  if (incomingTestimonials === undefined) {
    return existingTestimonials;
  }
  if (!Array.isArray(incomingTestimonials)) {
    return existingTestimonials;
  }

  const existing = (Array.isArray(existingTestimonials) ? existingTestimonials : []).map(toPlainTestimonial);
  const incoming = incomingTestimonials.map(toPlainTestimonial);

  const merged = incoming.map((inc) => {
    const match = existing.find((ex) => testimonialsMatchForMerge(ex, inc));
    if (!match) return inc;
    return {
      ...match,
      ...inc,
      email: match.email !== undefined ? match.email : inc.email,
      phone: match.phone !== undefined ? match.phone : inc.phone,
    };
  });

  for (const ex of existing) {
    if (!isTestimonialNotPubliclyVisible(ex)) continue;
    if (merged.some((row) => testimonialsMatchForMerge(ex, row))) continue;
    merged.push(ex);
  }

  return merged;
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
  mergeTestimonialsPreservingNonPublic,
  isAllowedPublicTestimonialKey,
};