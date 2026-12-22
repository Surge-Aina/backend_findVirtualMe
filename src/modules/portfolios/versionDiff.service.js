const SITE_SETTING_KEYS = Object.freeze([
  "title",
  "slug",
  "visibility",
  "hideBranding",
  "socialLinks",
  "themeId",
  "themeTokens",
  "layoutMode",
  "pageBannerDefaults",
  "navBrand",
  "subUserSettings",
]);

const OBJECT_SETTINGS_KEYS = new Set([
  "socialLinks",
  "themeTokens",
  "pageBannerDefaults",
  "navBrand",
  "subUserSettings",
]);

const FORBIDDEN_KEYS = new Set([
  "_id",
  "__v",
  "owner",
  "account",
  "portfolioId",
  "password",
  "token",
  "secret",
  "apiKey",
  "refreshToken",
]);

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sanitizeValue(value) {
  if (value === undefined) return null;
  if (value === null) return null;
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item));
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    out[key] = sanitizeValue(val);
  }
  return out;
}

function coerceSettingValue(key, raw) {
  if (raw === undefined || raw === null) {
    if (OBJECT_SETTINGS_KEYS.has(key)) return {};
    if (key === "hideBranding") return false;
    if (key === "layoutMode") return "auto";
    if (key === "themeId" || key === "title" || key === "slug") return "";
    if (key === "visibility") return "private";
    return null;
  }
  const sanitized = sanitizeValue(raw);
  if (OBJECT_SETTINGS_KEYS.has(key)) {
    if (!isPlainObject(sanitized) || Object.keys(sanitized).length === 0) return {};
    return sanitized;
  }
  return sanitized;
}

function normalizeSectionEntity(section, index) {
  if (!section || typeof section !== "object") return null;
  const ref = section.sectionRef != null && String(section.sectionRef).trim()
    ? String(section.sectionRef).trim()
    : null;
  const id = ref || (section._id != null ? String(section._id) : null);
  const type = String(section.type || "unknown");
  const order = Number.isFinite(Number(section.order)) ? Number(section.order) : index;
  return {
    id,
    type,
    order,
    visible: section.visible !== false,
    data: sanitizeValue(section.data || {}),
  };
}

function normalizeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    const settings = {};
    for (const key of SITE_SETTING_KEYS) {
      settings[key] = coerceSettingValue(key, undefined);
    }
    return { settings, sections: [] };
  }
  const settings = {};
  for (const key of SITE_SETTING_KEYS) {
    settings[key] = coerceSettingValue(key, snapshot[key]);
  }
  const sections = (Array.isArray(snapshot.sections) ? snapshot.sections : [])
    .map((s, i) => normalizeSectionEntity(s, i))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order || a.type.localeCompare(b.type));
  return { settings, sections };
}

function stableStringify(value) {
  return JSON.stringify(value);
}

function alignSections(fromEntities, toEntities) {
  const matchedFrom = new Set();
  const matchedTo = new Set();
  const pairs = [];

  const toById = new Map();
  toEntities.forEach((section, index) => {
    if (section.id) toById.set(section.id, index);
  });

  fromEntities.forEach((fromSection, fromIndex) => {
    if (!fromSection.id) return;
    const toIndex = toById.get(fromSection.id);
    if (toIndex === undefined || matchedTo.has(toIndex)) return;
    pairs.push({ from: fromSection, to: toEntities[toIndex], key: fromSection.id });
    matchedFrom.add(fromIndex);
    matchedTo.add(toIndex);
  });

  fromEntities.forEach((fromSection, fromIndex) => {
    if (matchedFrom.has(fromIndex)) return;
    for (let toIndex = 0; toIndex < toEntities.length; toIndex += 1) {
      if (matchedTo.has(toIndex)) continue;
      const toSection = toEntities[toIndex];
      if (fromSection.type !== toSection.type) continue;
      if (stableStringify(fromSection.data) !== stableStringify(toSection.data)) continue;
      const key = fromSection.id || toSection.id || `match:${fromSection.type}:${pairs.length}`;
      pairs.push({ from: fromSection, to: toSection, key });
      matchedFrom.add(fromIndex);
      matchedTo.add(toIndex);
      break;
    }
  });

  const unmatchedFrom = fromEntities.filter((_, index) => !matchedFrom.has(index));
  const unmatchedTo = toEntities.filter((_, index) => !matchedTo.has(index));

  return { pairs, unmatchedFrom, unmatchedTo };
}

function pushFieldChanges(changes, before, after, basePath, sectionType, sectionId) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const b = before?.[key];
    const a = after?.[key];
    if (stableStringify(b) === stableStringify(a)) continue;
    if (isPlainObject(b) && isPlainObject(a)) {
      pushFieldChanges(changes, b, a, `${basePath}.${key}`, sectionType, sectionId);
      continue;
    }
    if (Array.isArray(b) && Array.isArray(a)) {
      if (stableStringify(b) !== stableStringify(a)) {
        changes.push({
          kind: "changed",
          sectionType,
          sectionId,
          path: basePath ? `${basePath}.${key}` : key,
          before: cloneJson(b),
          after: cloneJson(a),
        });
      }
      continue;
    }
    changes.push({
      kind: "changed",
      sectionType,
      sectionId,
      path: basePath ? `${basePath}.${key}` : key,
      before: cloneJson(b ?? null),
      after: cloneJson(a ?? null),
    });
  }
}

/**
 * Pure diff of two portfolio snapshots (draft, published, or saved version).
 */
function comparePortfolioSnapshots(fromSnapshot, toSnapshot, meta = {}) {
  const from = normalizeSnapshot(fromSnapshot);
  const to = normalizeSnapshot(toSnapshot);

  const changes = [];
  const summary = { added: 0, removed: 0, moved: 0, changed: 0 };

  for (const key of SITE_SETTING_KEYS) {
    const b = from.settings[key];
    const a = to.settings[key];
    if (stableStringify(b) === stableStringify(a)) continue;
    summary.changed += 1;
    changes.push({
      kind: "changed",
      sectionType: null,
      sectionId: null,
      path: `settings.${key}`,
      before: cloneJson(b ?? null),
      after: cloneJson(a ?? null),
    });
  }

  const { pairs, unmatchedFrom, unmatchedTo } = alignSections(from.sections, to.sections);

  for (const section of unmatchedTo) {
    summary.added += 1;
    const sectionId = section.id || `${section.type}@${section.order}`;
    changes.push({
      kind: "added",
      sectionType: section.type,
      sectionId,
      path: "sections",
      before: null,
      after: { type: section.type, order: section.order, visible: section.visible, data: section.data },
    });
  }

  for (const section of unmatchedFrom) {
    summary.removed += 1;
    const sectionId = section.id || `${section.type}@${section.order}`;
    changes.push({
      kind: "removed",
      sectionType: section.type,
      sectionId,
      path: "sections",
      before: { type: section.type, order: section.order, visible: section.visible, data: section.data },
      after: null,
    });
  }

  for (const { from: fromSection, to: toSection, key } of pairs) {
    const sectionId = key;

    if (fromSection.order !== toSection.order) {
      summary.moved += 1;
      changes.push({
        kind: "moved",
        sectionType: fromSection.type,
        sectionId,
        path: "sections.order",
        before: fromSection.order,
        after: toSection.order,
      });
    }

    if (fromSection.visible !== toSection.visible) {
      summary.changed += 1;
      changes.push({
        kind: "changed",
        sectionType: fromSection.type,
        sectionId,
        path: "sections.visible",
        before: fromSection.visible,
        after: toSection.visible,
      });
    }

    if (fromSection.type !== toSection.type) {
      summary.changed += 1;
      changes.push({
        kind: "changed",
        sectionType: fromSection.type,
        sectionId,
        path: "sections.type",
        before: fromSection.type,
        after: toSection.type,
      });
    }

    const lengthBefore = changes.length;
    pushFieldChanges(
      changes,
      fromSection.data || {},
      toSection.data || {},
      "sections.data",
      fromSection.type,
      sectionId
    );
    summary.changed += changes.length - lengthBefore;
  }

  return {
    siteId: meta.siteId ? String(meta.siteId) : undefined,
    from: meta.from || null,
    to: meta.to || null,
    summary,
    changes,
  };
}

module.exports = {
  SITE_SETTING_KEYS,
  comparePortfolioSnapshots,
  normalizeSnapshot,
  sanitizeValue,
  alignSections,
};