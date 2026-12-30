const { isKnownBlockType } = require("./models/blockTypes");
const { isPortfolioLegacySectionCompatEnabled } = require("../../shared/config/portfolioLegacySectionCompat");

function sectionIdStr(section) {
  const id = section?._id ?? section?.id;
  return id != null ? String(id) : "";
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function deepValueEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a == null || b == null) return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepValueEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    }
    return keysA.every((key) => deepValueEqual(a[key], b[key]));
  }
  return false;
}

const KNOWN_LAYOUT_MODES = ["auto", "singleSection", "stacked"];

function isLegacyStoredLayoutMode(layoutMode) {
  if (layoutMode === undefined || layoutMode === null || layoutMode === "") {
    return false;
  }
  return !KNOWN_LAYOUT_MODES.includes(String(layoutMode).trim());
}

function isStoredLegacySection(section) {
  const type = typeof section?.type === "string" ? section.type.trim() : "";
  return type.length > 0 && !isKnownBlockType(type);
}

function buildLegacyBaselineMap(baselineSections) {
  const map = new Map();
  if (!Array.isArray(baselineSections)) return map;
  for (const stored of baselineSections) {
    const id = sectionIdStr(stored);
    if (id && isStoredLegacySection(stored)) {
      map.set(id, stored);
    }
  }
  return map;
}

function legacyCompatError(message, code, details) {
  const { portfolioValidationError } = require("./portfolioSettingsValidation");
  return portfolioValidationError(message, { code, details });
}

function prepareLegacyPreservedSection(incoming, stored, index, PortfolioValidationError) {
  const id = sectionIdStr(incoming);
  const type = typeof incoming.type === "string" ? incoming.type.trim() : "";
  if (type !== String(stored.type).trim()) {
    throw legacyCompatError("Cannot change legacy section type", "LEGACY_SECTION_TYPE_CHANGE", {
      sectionId: id,
    });
  }
  if (!deepValueEqual(incoming.data, stored.data)) {
    throw legacyCompatError("Cannot change legacy section data", "LEGACY_SECTION_DATA_CHANGE", {
      sectionId: id,
    });
  }
  const storedHidden = stored.visible === false;
  const nextVisible =
    incoming.visible === undefined ? stored.visible !== false : Boolean(incoming.visible);
  if (storedHidden && nextVisible) {
    throw legacyCompatError("Cannot show a hidden legacy section", "LEGACY_SECTION_REVEAL", {
      sectionId: id,
    });
  }
  const order =
    incoming.order === undefined || incoming.order === null
      ? index
      : Number(incoming.order);
  if (!Number.isFinite(order)) {
    throw new PortfolioValidationError(`Section order for "${type}" must be a number`, {
      code: "INVALID_SECTION_ORDER",
      details: { blockType: type },
    });
  }
  return {
    type: stored.type,
    order,
    visible: nextVisible,
    data: stored.data ?? {},
    _id: stored._id ?? incoming._id,
  };
}

module.exports = {
  buildLegacyBaselineMap,
  isLegacyStoredLayoutMode,
  isPlainObject,
  isPortfolioLegacySectionCompatEnabled,
  isStoredLegacySection,
  deepValueEqual,
  legacyCompatError,
  prepareLegacyPreservedSection,
  sectionIdStr,
};