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

function normalizeSection(section, index) {
  if (!section || typeof section !== "object") return null;
  const id = section._id != null ? String(section._id) : "";
  const type = String(section.type || "unknown");
  const order = Number.isFinite(Number(section.order)) ? Number(section.order) : index;
  return {
    sectionId: id || `${type}@${order}`,
    type,
    order,
    visible: section.visible !== false,
    data: sanitizeValue(section.data || {}),
  };
}

function normalizeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") {
    return { settings: {}, sections: [] };
  }
  const settings = {};
  for (const key of SITE_SETTING_KEYS) {
    if (snapshot[key] !== undefined) {
      settings[key] = sanitizeValue(snapshot[key]);
    }
  }
  const sections = (Array.isArray(snapshot.sections) ? snapshot.sections : [])
    .map((s, i) => normalizeSection(s, i))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order || a.sectionId.localeCompare(b.sectionId));
  return { settings, sections };
}

function stableStringify(value) {
  return JSON.stringify(value);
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

  const fromById = new Map(from.sections.map((s) => [s.sectionId, s]));
  const toById = new Map(to.sections.map((s) => [s.sectionId, s]));

  for (const [id, section] of toById) {
    if (!fromById.has(id)) {
      summary.added += 1;
      changes.push({
        kind: "added",
        sectionType: section.type,
        sectionId: id,
        path: "sections",
        before: null,
        after: { type: section.type, order: section.order, visible: section.visible, data: section.data },
      });
    }
  }

  for (const [id, section] of fromById) {
    if (!toById.has(id)) {
      summary.removed += 1;
      changes.push({
        kind: "removed",
        sectionType: section.type,
        sectionId: id,
        path: "sections",
        before: { type: section.type, order: section.order, visible: section.visible, data: section.data },
        after: null,
      });
    }
  }

  for (const [id, fromSection] of fromById) {
    const toSection = toById.get(id);
    if (!toSection) continue;

    if (fromSection.order !== toSection.order) {
      summary.moved += 1;
      changes.push({
        kind: "moved",
        sectionType: fromSection.type,
        sectionId: id,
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
        sectionId: id,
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
        sectionId: id,
        path: "sections.type",
        before: fromSection.type,
        after: toSection.type,
      });
    }

    const beforeData = fromSection.data || {};
    const afterData = toSection.data || {};
    const lengthBefore = changes.length;
    pushFieldChanges(changes, beforeData, afterData, "sections.data", fromSection.type, id);
    summary.changed += changes.length - lengthBefore;
  }

  const fromOrder = from.sections.map((s) => s.sectionId).join(",");
  const toOrder = to.sections.map((s) => s.sectionId).join(",");
  if (fromOrder !== toOrder && summary.moved === 0 && from.sections.length === to.sections.length) {
    const sharedIds = [...fromById.keys()].filter((id) => toById.has(id));
    if (sharedIds.length > 0) {
      summary.moved += 1;
      changes.push({
        kind: "moved",
        sectionType: null,
        sectionId: null,
        path: "sections",
        before: from.sections.map((s) => s.sectionId),
        after: to.sections.map((s) => s.sectionId),
      });
    }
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
};