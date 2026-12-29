class SectionDataValidationError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "PortfolioValidationError";
    this.status = 400;
    this.code = "INVALID_SECTION_DATA";
    this.details = details;
  }
}

function isForbiddenKey(key) {
  return (
    key === "__proto__" ||
    key === "constructor" ||
    key === "prototype" ||
    (typeof key === "string" && key.startsWith("$"))
  );
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function rejectPatch(message, details) {
  throw new SectionDataValidationError(message, details);
}

function assertAllowedUrl(value, field) {
  if (value === undefined || value === null || value === "") return "";
  const trimmed = String(value).trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:")) {
    rejectPatch(`Invalid URL in ${field}`, { field });
  }
  let protocol;
  try {
    protocol = new URL(trimmed).protocol;
  } catch (_err) {
    rejectPatch(`Invalid URL in ${field}`, { field });
  }
  if (protocol !== "http:" && protocol !== "https:" && protocol !== "mailto:") {
    rejectPatch(`${field} must use http, https, or mailto`, { field });
  }
  return trimmed;
}

const MAX_STRING = 4000;
const MAX_SHORT_STRING = 512;
const MAX_ITEM_ARRAY = 50;
const MAX_SKILL_ITEMS = 200;
const MAX_HIGHLIGHTS = 30;

const SUMMARY_MCP_FIELDS = new Set([
  "name",
  "title",
  "summary",
  "bio",
  "email",
  "phone",
  "location",
  "profileImage",
  "resumeUrl",
]);

const CONTACT_MCP_FIELDS = new Set([
  "email",
  "phone",
  "location",
  "headline",
  "title",
  "submitText",
  "buttonText",
  "whatsapp",
  "address",
  "formTitle",
  "hours",
  "note",
  "subtitle",
]);

const URL_KEYS = new Set([
  "resumeUrl",
  "profileImage",
  "url",
  "imageUrl",
  "githubUrl",
  "link",
  "liveUrl",
]);

function assertPatchObject(fields, blockType) {
  if (!isPlainObject(fields)) {
    rejectPatch("fields must be an object", { field: "fields", blockType });
  }
  for (const key of Object.keys(fields)) {
    if (isForbiddenKey(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType });
    }
  }
}

function assertStrictString(value, field, max = MAX_STRING) {
  if (typeof value !== "string") {
    rejectPatch("Field must be a string", { field });
  }
  if (value.length > max) {
    rejectPatch("Field exceeds maximum length", { field });
  }
  return value;
}

function validateStrictUrl(value, field) {
  if (value === undefined || value === "") return "";
  if (value === null || typeof value !== "string") {
    rejectPatch("URL must be a string", { field });
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:") || trimmed.startsWith("//")) {
    rejectPatch("Invalid URL", { field });
  }
  return assertAllowedUrl(trimmed, field);
}

function validateContactAddress(address) {
  if (!isPlainObject(address)) {
    rejectPatch("address must be an object", { field: "address" });
  }
  const allowed = ["street", "city", "state", "zip"];
  for (const key of Object.keys(address)) {
    if (!allowed.includes(key)) {
      rejectPatch("Unknown address field", { field: "address" });
    }
  }
  const out = {};
  for (const key of allowed) {
    if (address[key] === undefined) continue;
    out[key] = assertStrictString(address[key], `address.${key}`, MAX_SHORT_STRING);
  }
  return out;
}

function validateSkillsPatch(fields) {
  assertPatchObject(fields, "skills");
  for (const key of Object.keys(fields)) {
    if (key !== "items") rejectPatch("Unknown field", { field: "fields", blockType: "skills" });
  }
  if (fields.items === undefined) return {};
  if (!Array.isArray(fields.items)) {
    rejectPatch("items must be an array", { field: "items", blockType: "skills" });
  }
  if (fields.items.length > MAX_SKILL_ITEMS) {
    rejectPatch("Too many skill items", { field: "items", blockType: "skills" });
  }
  const items = fields.items.map((item, index) => {
    if (typeof item !== "string" || !item.trim()) {
      rejectPatch("Skill item must be a non-empty string", { field: "items", index });
    }
    if (item.length > MAX_SHORT_STRING) {
      rejectPatch("Skill item too long", { field: "items", index });
    }
    return item;
  });
  return { items };
}

function validateExperienceItem(raw, index) {
  if (!isPlainObject(raw)) {
    rejectPatch("Experience item must be an object", { field: "items", index });
  }
  const allowed = ["title", "company", "location", "startDate", "endDate", "description", "highlights"];
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      rejectPatch("Unknown experience field", { field: "items", index });
    }
  }
  const out = {};
  for (const key of ["title", "company", "location", "startDate", "endDate", "description"]) {
    if (raw[key] === undefined) continue;
    out[key] = assertStrictString(raw[key], `items[${index}].${key}`, MAX_SHORT_STRING);
  }
  if (raw.description !== undefined) {
    out.description = assertStrictString(raw.description, `items[${index}].description`, MAX_STRING);
  }
  if (raw.highlights !== undefined) {
    if (!Array.isArray(raw.highlights)) {
      rejectPatch("highlights must be an array", { field: "items", index });
    }
    if (raw.highlights.length > MAX_HIGHLIGHTS) {
      rejectPatch("Too many highlights", { field: "items", index });
    }
    out.highlights = raw.highlights.map((h, hi) =>
      assertStrictString(h, `items[${index}].highlights[${hi}]`, MAX_STRING)
    );
  }
  return out;
}

function validateProjectItem(raw, index) {
  if (!isPlainObject(raw)) {
    rejectPatch("Project item must be an object", { field: "items", index });
  }
  const allowed = new Set([
    "title",
    "name",
    "description",
    "about",
    "time",
    "url",
    "imageUrl",
    "githubUrl",
    "link",
    "liveUrl",
    "technologies",
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      rejectPatch("Unknown project field", { field: "items", index });
    }
  }
  const out = {};
  for (const key of ["title", "name", "description", "about", "time"]) {
    if (raw[key] === undefined) continue;
    out[key] = assertStrictString(raw[key], `items[${index}].${key}`);
  }
  if (raw.title !== undefined && raw.name === undefined) {
    out.name = out.title;
  }
  for (const key of ["url", "imageUrl", "githubUrl", "link", "liveUrl"]) {
    if (raw[key] === undefined) continue;
    out[key] = validateStrictUrl(raw[key], `items[${index}].${key}`);
  }
  if (raw.technologies !== undefined) {
    if (!Array.isArray(raw.technologies)) {
      rejectPatch("technologies must be an array", { field: "items", index });
    }
    if (raw.technologies.length > 30) {
      rejectPatch("Too many technologies", { field: "items", index });
    }
    out.technologies = raw.technologies.map((t, ti) =>
      assertStrictString(t, `items[${index}].technologies[${ti}]`, MAX_SHORT_STRING)
    );
  }
  return out;
}

function validateEducationItem(raw, index) {
  if (!isPlainObject(raw)) {
    rejectPatch("Education item must be an object", { field: "items", index });
  }
  const allowed = new Set([
    "school",
    "degree",
    "field",
    "fieldOfStudy",
    "startDate",
    "endDate",
    "description",
    "degrees",
    "awards",
    "gpa",
  ]);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      rejectPatch("Unknown education field", { field: "items", index });
    }
  }
  const out = {};
  for (const key of ["school", "degree", "field", "fieldOfStudy", "startDate", "endDate", "description", "gpa"]) {
    if (raw[key] === undefined) continue;
    out[key] = assertStrictString(raw[key], `items[${index}].${key}`, MAX_SHORT_STRING);
  }
  if (raw.degrees !== undefined) {
    if (!Array.isArray(raw.degrees)) {
      rejectPatch("degrees must be an array", { field: "items", index });
    }
    out.degrees = raw.degrees.map((d, di) =>
      assertStrictString(d, `items[${index}].degrees[${di}]`, MAX_SHORT_STRING)
    );
  }
  if (raw.awards !== undefined) {
    if (!Array.isArray(raw.awards)) {
      rejectPatch("awards must be an array", { field: "items", index });
    }
    out.awards = raw.awards.map((a, ai) =>
      assertStrictString(a, `items[${index}].awards[${ai}]`, MAX_SHORT_STRING)
    );
  }
  return out;
}

function validateListItemsPatch(fields, blockType, mapItem) {
  assertPatchObject(fields, blockType);
  for (const key of Object.keys(fields)) {
    if (key !== "items") {
      rejectPatch("Unknown field", { field: "fields", blockType });
    }
  }
  if (fields.items === undefined) return {};
  if (!Array.isArray(fields.items)) {
    rejectPatch("items must be an array", { field: "items", blockType });
  }
  if (fields.items.length > MAX_ITEM_ARRAY) {
    rejectPatch("Too many items", { field: "items", blockType });
  }
  return { items: fields.items.map((item, index) => mapItem(item, index)) };
}

function validateSummaryPatch(fields) {
  assertPatchObject(fields, "summary");
  for (const key of Object.keys(fields)) {
    if (!SUMMARY_MCP_FIELDS.has(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType: "summary" });
    }
  }
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (URL_KEYS.has(key) || key === "profileImage" || key === "resumeUrl") {
      out[key] = validateStrictUrl(value, key);
    } else {
      out[key] = assertStrictString(value, key, key === "email" ? MAX_SHORT_STRING : MAX_STRING);
    }
  }
  return out;
}

function validateContactPatch(fields) {
  assertPatchObject(fields, "contact");
  for (const key of Object.keys(fields)) {
    if (!CONTACT_MCP_FIELDS.has(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType: "contact" });
    }
  }
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === "address") {
      out.address = validateContactAddress(value);
    } else {
      out[key] = assertStrictString(value, key, key === "location" ? MAX_STRING : MAX_SHORT_STRING);
    }
  }
  return out;
}

const CORE_SECTION_EDIT_TYPES = new Set([
  "summary",
  "contact",
  "skills",
  "experience",
  "projects",
  "education",
]);

const BUSINESS_SECTION_EDIT_TYPES = new Set(["services", "hours", "faq", "seo"]);

const SERVICES_ITEM_FIELDS = new Set([
  "title",
  "description",
  "icon",
  "image",
  "price",
  "duration",
  "features",
  "bullets",
]);

function assertStringArray(value, field, maxItems, maxLen = MAX_SHORT_STRING) {
  if (!Array.isArray(value)) {
    rejectPatch("Field must be an array", { field });
  }
  if (value.length > maxItems) {
    rejectPatch("Too many entries", { field });
  }
  return value.map((entry, index) => assertStrictString(entry, `${field}[${index}]`, maxLen));
}

function assertPriceValue(value, field) {
  if (typeof value === "string") {
    return assertStrictString(value, field, MAX_SHORT_STRING);
  }
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  rejectPatch("price must be a string or non-negative number", { field });
}

function validateServiceItem(raw, index) {
  if (!isPlainObject(raw)) {
    rejectPatch("Service item must be an object", { field: "items", index });
  }
  for (const key of Object.keys(raw)) {
    if (!SERVICES_ITEM_FIELDS.has(key)) {
      rejectPatch("Unknown services field", { field: "items", index });
    }
  }
  const out = {};
  for (const key of ["title", "description", "icon", "duration"]) {
    if (raw[key] === undefined) continue;
    out[key] = assertStrictString(raw[key], `items[${index}].${key}`, MAX_STRING);
  }
  if (raw.image !== undefined) {
    out.image = validateStrictUrl(raw.image, `items[${index}].image`);
  }
  if (raw.price !== undefined) {
    out.price = assertPriceValue(raw.price, `items[${index}].price`);
  }
  if (raw.features !== undefined) {
    out.features = assertStringArray(raw.features, `items[${index}].features`, MAX_HIGHLIGHTS);
  }
  if (raw.bullets !== undefined) {
    out.bullets = assertStringArray(raw.bullets, `items[${index}].bullets`, MAX_HIGHLIGHTS);
  }
  return out;
}

function validateServicesPatch(fields) {
  assertPatchObject(fields, "services");
  for (const key of Object.keys(fields)) {
    if (!["sectionTitle", "sectionIntro", "items"].includes(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType: "services" });
    }
  }
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.sectionIntro !== undefined) {
    out.sectionIntro = assertStrictString(fields.sectionIntro, "sectionIntro", MAX_STRING);
  }
  if (fields.items !== undefined) {
    if (!Array.isArray(fields.items)) {
      rejectPatch("items must be an array", { field: "items", blockType: "services" });
    }
    if (fields.items.length > MAX_ITEM_ARRAY) {
      rejectPatch("Too many items", { field: "items", blockType: "services" });
    }
    out.items = fields.items.map((item, index) => validateServiceItem(item, index));
  }
  return out;
}

function validateHoursPatch(fields) {
  assertPatchObject(fields, "hours");
  const allowed = ["weekdaysLabel", "weekdays", "saturday", "sunday"];
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType: "hours" });
    }
  }
  const out = {};
  for (const key of allowed) {
    if (fields[key] === undefined) continue;
    out[key] = assertStrictString(fields[key], key, MAX_SHORT_STRING);
  }
  return out;
}

function validateFaqItem(raw, index) {
  if (!isPlainObject(raw)) {
    rejectPatch("FAQ item must be an object", { field: "items", index });
  }
  for (const key of Object.keys(raw)) {
    if (key !== "question" && key !== "answer") {
      rejectPatch("Unknown FAQ field", { field: "items", index });
    }
  }
  const out = {};
  if (raw.question !== undefined) {
    out.question = assertStrictString(raw.question, `items[${index}].question`, MAX_STRING);
  }
  if (raw.answer !== undefined) {
    out.answer = assertStrictString(raw.answer, `items[${index}].answer`, MAX_STRING);
  }
  return out;
}

function validateFaqPatch(fields) {
  assertPatchObject(fields, "faq");
  for (const key of Object.keys(fields)) {
    if (!["sectionTitle", "sectionIntro", "items"].includes(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType: "faq" });
    }
  }
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.sectionIntro !== undefined) {
    out.sectionIntro = assertStrictString(fields.sectionIntro, "sectionIntro", MAX_STRING);
  }
  if (fields.items !== undefined) {
    if (!Array.isArray(fields.items)) {
      rejectPatch("items must be an array", { field: "items", blockType: "faq" });
    }
    if (fields.items.length > MAX_ITEM_ARRAY) {
      rejectPatch("Too many items", { field: "items", blockType: "faq" });
    }
    out.items = fields.items.map((item, index) => validateFaqItem(item, index));
  }
  return out;
}

function validateSeoPatch(fields) {
  assertPatchObject(fields, "seo");
  const allowed = ["siteTitle", "metaDescription", "keywords"];
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) {
      rejectPatch("Unknown field", { field: "fields", blockType: "seo" });
    }
  }
  const out = {};
  for (const key of allowed) {
    if (fields[key] === undefined) continue;
    out[key] = assertStrictString(fields[key], key, key === "metaDescription" ? MAX_STRING : MAX_SHORT_STRING);
  }
  return out;
}

function validateBusinessSectionPatch(blockType, fields) {
  if (!BUSINESS_SECTION_EDIT_TYPES.has(blockType)) {
    rejectPatch("Section type cannot be edited with this tool", { field: "sectionId", blockType });
  }
  switch (blockType) {
    case "services":
      return validateServicesPatch(fields);
    case "hours":
      return validateHoursPatch(fields);
    case "faq":
      return validateFaqPatch(fields);
    case "seo":
      return validateSeoPatch(fields);
    default:
      rejectPatch("Unsupported section type", { blockType });
      return {};
  }
}

function validateCoreSectionPatch(blockType, fields) {
  if (!CORE_SECTION_EDIT_TYPES.has(blockType)) {
    rejectPatch("Section type cannot be edited with this tool", { field: "sectionId", blockType });
  }
  switch (blockType) {
    case "summary":
      return validateSummaryPatch(fields);
    case "contact":
      return validateContactPatch(fields);
    case "skills":
      return validateSkillsPatch(fields);
    case "experience":
      return validateListItemsPatch(fields, "experience", validateExperienceItem);
    case "projects":
      return validateListItemsPatch(fields, "projects", validateProjectItem);
    case "education":
      return validateListItemsPatch(fields, "education", validateEducationItem);
    default:
      rejectPatch("Unsupported section type", { blockType });
      return {};
  }
}

module.exports = {
  CORE_SECTION_EDIT_TYPES,
  BUSINESS_SECTION_EDIT_TYPES,
  validateCoreSectionPatch,
  validateBusinessSectionPatch,
};