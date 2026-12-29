const {
  SectionDataValidationError,
  MAX_SHORT_STRING,
  MAX_CONTENT_STRING,
  MAX_ITEM_ARRAY,
  isForbiddenKey,
  isPlainObject,
  rejectPatch,
  assertStrictString,
  assertHttpOrSameSitePath,
  assertPatchKeys,
  assertObjectKeys,
} = require("./mediaSectionPatch");

const PROFILE_SECTION_EDIT_TYPES = new Set([
  "caseStudy",
  "certifications",
  "languages",
  "process",
  "testimonials",
]);

const PROFILE_SECTION_ADD_TYPES = new Set(["caseStudy", "certifications", "languages"]);

const CASE_STUDY_PATCH_KEYS = new Set([
  "title",
  "client",
  "industry",
  "challenge",
  "solution",
  "outcome",
  "tools",
  "metrics",
  "link",
]);

const CERTIFICATIONS_PATCH_KEYS = new Set(["sectionTitle", "items"]);
const CERTIFICATION_ITEM_KEYS = new Set([
  "name",
  "issuer",
  "credentialId",
  "earnedDate",
  "expiresDate",
  "url",
]);

const LANGUAGES_PATCH_KEYS = new Set(["sectionTitle", "items"]);
const LANGUAGE_ITEM_KEYS = new Set(["name", "proficiency"]);

const PROCESS_PATCH_KEYS = new Set(["sectionTitle", "steps"]);
const PROCESS_STEP_KEYS = new Set(["number", "title", "description"]);

const TESTIMONIALS_PATCH_KEYS = new Set(["sectionTitle", "items"]);
const TESTIMONIAL_ITEM_KEYS = new Set(["quote", "name", "service", "location"]);

const CASE_STUDY_LONG_FIELDS = new Set(["challenge", "solution", "outcome"]);
const CASE_STUDY_LINK_KEYS = new Set(["link"]);
const CERT_URL_KEYS = new Set(["url"]);

const PROCESS_DESCRIPTION_MAX = 512;

function assertOptionalInteger(value, field, min, max) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    rejectPatch(`${field} must be an integer`, { field });
  }
  if (value < min || value > max) {
    rejectPatch(`${field} must be between ${min} and ${max}`, { field });
  }
  return value;
}

function validateStringList(raw, field, blockType) {
  if (!Array.isArray(raw)) {
    rejectPatch(`${field} must be an array`, { field, blockType });
  }
  if (raw.length > MAX_ITEM_ARRAY) {
    rejectPatch(`${field} exceeds maximum length`, { field, blockType });
  }
  return raw.map((entry, index) =>
    assertStrictString(entry, `${field}[${index}]`, MAX_SHORT_STRING)
  );
}

function validateCaseStudyPatch(fields) {
  const blockType = "caseStudy";
  assertPatchKeys(fields, CASE_STUDY_PATCH_KEYS, blockType);
  const out = {};
  for (const key of CASE_STUDY_PATCH_KEYS) {
    if (fields[key] === undefined) continue;
    if (key === "tools" || key === "metrics") {
      out[key] = validateStringList(fields[key], key, blockType);
    } else if (CASE_STUDY_LINK_KEYS.has(key)) {
      out[key] = assertHttpOrSameSitePath(fields[key], key);
    } else if (CASE_STUDY_LONG_FIELDS.has(key)) {
      out[key] = assertStrictString(fields[key], key, MAX_CONTENT_STRING);
    } else {
      out[key] = assertStrictString(fields[key], key, MAX_SHORT_STRING);
    }
  }
  return out;
}

function validateCertificationItem(raw, index, blockType) {
  assertObjectKeys(raw, CERTIFICATION_ITEM_KEYS, `items[${index}]`, blockType);
  const out = {};
  for (const key of CERTIFICATION_ITEM_KEYS) {
    if (raw[key] === undefined) continue;
    if (CERT_URL_KEYS.has(key)) {
      out[key] = assertHttpOrSameSitePath(raw[key], `items[${index}].${key}`);
    } else {
      out[key] = assertStrictString(raw[key], `items[${index}].${key}`, MAX_SHORT_STRING);
    }
  }
  return out;
}

function validateCertificationsPatch(fields) {
  const blockType = "certifications";
  assertPatchKeys(fields, CERTIFICATIONS_PATCH_KEYS, blockType);
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.items !== undefined) {
    if (!Array.isArray(fields.items)) {
      rejectPatch("items must be an array", { field: "items", blockType });
    }
    if (fields.items.length > MAX_ITEM_ARRAY) {
      rejectPatch("items exceeds maximum length", { field: "items", blockType });
    }
    out.items = fields.items.map((row, index) => validateCertificationItem(row, index, blockType));
  }
  return out;
}

function validateLanguageItem(raw, index, blockType) {
  assertObjectKeys(raw, LANGUAGE_ITEM_KEYS, `items[${index}]`, blockType);
  const out = {};
  for (const key of LANGUAGE_ITEM_KEYS) {
    if (raw[key] === undefined) continue;
    out[key] = assertStrictString(raw[key], `items[${index}].${key}`, MAX_SHORT_STRING);
  }
  return out;
}

function validateLanguagesPatch(fields) {
  const blockType = "languages";
  assertPatchKeys(fields, LANGUAGES_PATCH_KEYS, blockType);
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.items !== undefined) {
    if (!Array.isArray(fields.items)) {
      rejectPatch("items must be an array", { field: "items", blockType });
    }
    if (fields.items.length > MAX_ITEM_ARRAY) {
      rejectPatch("items exceeds maximum length", { field: "items", blockType });
    }
    out.items = fields.items.map((row, index) => validateLanguageItem(row, index, blockType));
  }
  return out;
}

function assertProcessStepNumber(value, field) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > 99) {
      rejectPatch(`${field} must be an integer between 0 and 99`, { field });
    }
    return value;
  }
  if (typeof value === "string") {
    return assertStrictString(value, field, MAX_SHORT_STRING);
  }
  rejectPatch(`${field} must be a number or string`, { field });
  return undefined;
}

function validateProcessStep(raw, index, blockType) {
  assertObjectKeys(raw, PROCESS_STEP_KEYS, `steps[${index}]`, blockType);
  const out = {};
  if (raw.number !== undefined) {
    out.number = assertProcessStepNumber(raw.number, `steps[${index}].number`);
  }
  for (const key of ["title", "description"]) {
    if (raw[key] === undefined) continue;
    const max = key === "description" ? PROCESS_DESCRIPTION_MAX : MAX_SHORT_STRING;
    out[key] = assertStrictString(raw[key], `steps[${index}].${key}`, max);
  }
  return out;
}

function validateProcessPatch(fields) {
  const blockType = "process";
  assertPatchKeys(fields, PROCESS_PATCH_KEYS, blockType);
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.steps !== undefined) {
    if (!Array.isArray(fields.steps)) {
      rejectPatch("steps must be an array", { field: "steps", blockType });
    }
    if (fields.steps.length > MAX_ITEM_ARRAY) {
      rejectPatch("steps exceeds maximum length", { field: "steps", blockType });
    }
    out.steps = fields.steps.map((row, index) => validateProcessStep(row, index, blockType));
  }
  return out;
}

function validateTestimonialItem(raw, index, blockType) {
  assertObjectKeys(raw, TESTIMONIAL_ITEM_KEYS, `items[${index}]`, blockType);
  const out = {};
  for (const key of TESTIMONIAL_ITEM_KEYS) {
    if (raw[key] === undefined) continue;
    const max = key === "quote" ? MAX_CONTENT_STRING : MAX_SHORT_STRING;
    out[key] = assertStrictString(raw[key], `items[${index}].${key}`, max);
  }
  return out;
}

function validateTestimonialsPatch(fields) {
  const blockType = "testimonials";
  assertPatchKeys(fields, TESTIMONIALS_PATCH_KEYS, blockType);
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.items !== undefined) {
    if (!Array.isArray(fields.items)) {
      rejectPatch("items must be an array", { field: "items", blockType });
    }
    if (fields.items.length > MAX_ITEM_ARRAY) {
      rejectPatch("items exceeds maximum length", { field: "items", blockType });
    }
    out.items = fields.items.map((row, index) => validateTestimonialItem(row, index, blockType));
  }
  return out;
}

function validateProfileSectionPatch(sectionType, fields) {
  if (!PROFILE_SECTION_EDIT_TYPES.has(sectionType)) {
    rejectPatch("Unsupported section type", { field: "sectionId" });
  }
  if (!isPlainObject(fields)) {
    rejectPatch("fields must be an object", { field: "fields", blockType: sectionType });
  }
  for (const key of Object.keys(fields)) {
    if (isForbiddenKey(key)) {
      rejectPatch("Unknown field", { field: key, blockType: sectionType });
    }
  }
  switch (sectionType) {
    case "caseStudy":
      return validateCaseStudyPatch(fields);
    case "certifications":
      return validateCertificationsPatch(fields);
    case "languages":
      return validateLanguagesPatch(fields);
    case "process":
      return validateProcessPatch(fields);
    case "testimonials":
      return validateTestimonialsPatch(fields);
    default:
      rejectPatch("Unsupported section type", { field: "sectionId" });
      return {};
  }
}

module.exports = {
  PROFILE_SECTION_EDIT_TYPES,
  PROFILE_SECTION_ADD_TYPES,
  SectionDataValidationError,
  validateProfileSectionPatch,
};