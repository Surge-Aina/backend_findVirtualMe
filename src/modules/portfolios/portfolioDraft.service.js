const mongoose = require("mongoose");
const Portfolio = require("./models/Portfolio");
const PortfolioDraft = require("./models/PortfolioDraft");
const PortfolioVersion = require("./models/PortfolioVersion");
const { notifySitePublished, notifyBusinessProfileUpdated } = require("../public-api/lifecycleEvents");
const { isVersionRestoreStabilityEnabled } = require("../../shared/config/versionRestoreStability");
const { isVersionRevertBackupEnabled } = require("../../shared/config/versionRevertBackup");
const { isMcpPreEditVersionEnabled } = require("../../shared/config/mcpPreEditVersion");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isPortfolioEditPrevalidationEnabled } = require("../../shared/config/portfolioEditPrevalidation");
const { isPortfolioLegacySectionCompatEnabled } = require("../../shared/config/portfolioLegacySectionCompat");
const {
  isStoredLegacySection,
  legacyCompatError,
  isLegacyStoredLayoutMode,
} = require("./legacySectionCompat");
const {
  applyPortfolioSettingsValidation,
  assertFullSectionReorder,
  assertSectionIdsInSectionsUpdate,
  findSection,
  portfolioValidationError,
} = require("./portfolioSettingsValidation");
const MAX_VERSIONS_PER_SITE = 20;

function portfolioService() {
  return require("./portfolio.service");
}

function ps() {
  return portfolioService();
}

const CLIENT_BLOCKED_DRAFT_KEYS = ["source", "approvalState", "externalRef"];

const EDITABLE_KEYS = [
  "title",
  "slug",
  "visibility",
  "hideBranding",
  "socialLinks",
  "sections",
  "themeId",
  "themeTokens",
  "layoutMode",
  "pageBannerDefaults",
  "navBrand",
  "subUserSettings",
];

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value ?? {}));
}

function legacyCompatDraftSaveOptions() {
  return isPortfolioLegacySectionCompatEnabled() ? { validateModifiedOnly: true } : undefined;
}

function sectionIdStr(section) {
  return section?._id?.toString?.() || "";
}

function extractSnapshotFromDoc(doc) {
  const plain = ps().plainPortfolio(doc);
  if (!plain) return null;
  return {
    title: plain.title || "",
    slug: plain.slug || "",
    visibility: plain.visibility || "private",
    hideBranding: Boolean(plain.hideBranding),
    socialLinks: cloneJson(plain.socialLinks),
    themeId: plain.themeId || "",
    themeTokens: cloneJson(plain.themeTokens),
    layoutMode: plain.layoutMode || "auto",
    pageBannerDefaults: cloneJson(plain.pageBannerDefaults),
    navBrand: cloneJson(plain.navBrand),
    subUserSettings: cloneJson(plain.subUserSettings),
    sections: (plain.sections || []).map((s) => ({
      _id: s._id,
      type: s.type,
      order: s.order,
      visible: s.visible !== false,
      data: cloneJson(s.data),
    })),
  };
}

function draftToOwnerView(draft) {
  if (!draft) return null;
  const plain = ps().plainPortfolio(draft);
  return {
    portfolioId: plain.portfolioId,
    source: plain.source,
    approvalState: plain.approvalState,
    externalRef: plain.externalRef || {},
    title: plain.title,
    slug: plain.slug,
    visibility: plain.visibility,
    hideBranding: plain.hideBranding,
    socialLinks: plain.socialLinks,
    themeId: plain.themeId,
    themeTokens: plain.themeTokens,
    layoutMode: plain.layoutMode,
    pageBannerDefaults: plain.pageBannerDefaults,
    navBrand: plain.navBrand,
    subUserSettings: plain.subUserSettings,
    sections: plain.sections,
    updatedAt: plain.updatedAt,
    createdAt: plain.createdAt,
  };
}

function emitProfileChangeFromPublish(before, after) {
  const svc = ps();
  const nextDoc = svc.plainPortfolio(after);
  if (!nextDoc || !nextDoc.owner) return;
  const prev = svc.profileSnapshot(before);
  const next = svc.profileSnapshot(nextDoc);
  if (JSON.stringify(prev) === JSON.stringify(next)) return;
  notifyBusinessProfileUpdated({
    ownerId: nextDoc.owner,
    siteId: nextDoc._id,
    profile: next.profile,
    contact: next.contact,
    updatedAt: new Date(),
  });
}

async function getPublishedPortfolio(portfolioId) {
  return Portfolio.findById(portfolioId).lean();
}

async function ensureDraft(portfolioId, { source = "owner" } = {}) {
  let draft = await PortfolioDraft.findOne({ portfolioId });
  if (draft) return draft;

  const published = await Portfolio.findById(portfolioId);
  if (!published) return null;

  const snap = extractSnapshotFromDoc(published);
  draft = new PortfolioDraft({
    portfolioId,
    source,
    approvalState: "pending_owner",
    ...snap,
    sections: snap.sections.map((s) => ({
      _id: s._id,
      type: s.type,
      order: s.order,
      visible: s.visible,
      data: s.data,
    })),
  });
  try {
    const createOpts = isPortfolioLegacySectionCompatEnabled()
      ? { validateBeforeSave: false }
      : undefined;
    await draft.save(createOpts);
    return draft;
  } catch (err) {
    if (err.code === 11000) {
      const existing = await PortfolioDraft.findOne({ portfolioId });
      if (existing) return existing;
    }
    throw err;
  }
}

/**
 * Ensures a draft exists and stamps external (AI/API) write metadata.
 */
async function ensureDraftForSource(portfolioId, source) {
  if (!["ai", "api"].includes(source)) {
    return ensureDraft(portfolioId, { source: "owner" });
  }
  let draft = await PortfolioDraft.findOne({ portfolioId });
  if (draft) {
    draft.source = source;
    draft.approvalState = "pending_owner";
    await draft.save(legacyCompatDraftSaveOptions());
    return draft;
  }

  const created = await ensureDraft(portfolioId, { source });
  if (created && created.source !== source) {
    created.source = source;
    created.approvalState = "pending_owner";
    await created.save(legacyCompatDraftSaveOptions());
  }
  return created;
}

async function applyExternalDraftSource(draft, source) {
  if (!draft || !["ai", "api"].includes(source)) return draft;
  if (draft.source !== source || draft.approvalState !== "pending_owner") {
    draft.source = source;
    draft.approvalState = "pending_owner";
    await draft.save();
  }
  return draft;
}

async function deleteDraftAndVersionsForSite(portfolioId) {
  await Promise.all([
    PortfolioDraft.deleteMany({ portfolioId }),
    PortfolioVersion.deleteMany({ portfolioId }),
  ]);
}

const MAX_PUBLISH_VERSION_RETRIES = 8;

class VersionRevertBackupError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "VersionRevertBackupError";
    this.status = status;
    this.code = "validation_error";
  }
}

function parseStrictRevertVersionNumber(versionNumber) {
  if (versionNumber === undefined || versionNumber === null || versionNumber === "") {
    return null;
  }
  if (typeof versionNumber === "string" && versionNumber.trim() !== versionNumber) {
    return null;
  }
  const parsed = Number(versionNumber);
  if (!Number.isFinite(parsed) || parsed < 1 || !Number.isInteger(parsed)) {
    return null;
  }
  return parsed;
}

function normalizeVersionSnapshotForCompare(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return null;
  const sections = sectionsForVersionSnapshot(
    (snapshot.sections || []).map((section) => ({
      _id: section.sectionRef ?? section._id,
      type: section.type,
      order: section.order,
      visible: section.visible,
      data: section.data,
    }))
  );
  return {
    title: snapshot.title || "",
    slug: snapshot.slug || "",
    visibility: snapshot.visibility || "private",
    hideBranding: Boolean(snapshot.hideBranding),
    socialLinks: cloneJson(snapshot.socialLinks),
    themeId: snapshot.themeId || "",
    themeTokens: cloneJson(snapshot.themeTokens),
    layoutMode: snapshot.layoutMode || "auto",
    pageBannerDefaults: cloneJson(snapshot.pageBannerDefaults),
    navBrand: cloneJson(snapshot.navBrand),
    subUserSettings: cloneJson(snapshot.subUserSettings),
    sections,
  };
}

function versionSnapshotsEqual(a, b) {
  if (!a || !b) return false;
  const left = normalizeVersionSnapshotForCompare(a);
  const right = normalizeVersionSnapshotForCompare(b);
  return JSON.stringify(left) === JSON.stringify(right);
}

const SNAPSHOT_COMPARE_FIELDS = [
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
  "sections",
];

function changedSnapshotFieldNames(publishedSnapshot, draftSnapshot) {
  const left = normalizeVersionSnapshotForCompare(publishedSnapshot);
  const right = normalizeVersionSnapshotForCompare(draftSnapshot);
  if (!left || !right) return [];
  return SNAPSHOT_COMPARE_FIELDS.filter(
    (field) => JSON.stringify(left[field]) !== JSON.stringify(right[field])
  );
}

async function getSitePublishState(portfolioId) {
  const portfolio = await Portfolio.findById(portfolioId)
    .select("publishedVersionNumber")
    .lean();
  const rawPublished = portfolio?.publishedVersionNumber;
  const publishedVersionNumber =
    rawPublished && Number(rawPublished) > 0 ? Number(rawPublished) : null;

  if (!isSiteDraftsEnabled()) {
    return {
      publishedVersionNumber,
      hasUnpublishedChanges: false,
      changedFields: [],
    };
  }

  const draft = await PortfolioDraft.findOne({ portfolioId }).lean();
  if (!draft) {
    return {
      publishedVersionNumber,
      hasUnpublishedChanges: false,
      changedFields: [],
    };
  }

  const publishedDoc = await Portfolio.findById(portfolioId).lean();
  const publishedSnapshot = extractSnapshotFromDoc(publishedDoc);
  const draftSnapshot = extractSnapshotFromDoc(draft);
  const hasUnpublishedChanges = !versionSnapshotsEqual(publishedSnapshot, draftSnapshot);

  return {
    publishedVersionNumber,
    hasUnpublishedChanges,
    changedFields: hasUnpublishedChanges
      ? changedSnapshotFieldNames(publishedSnapshot, draftSnapshot)
      : [],
  };
}

async function latestStoredVersionSnapshot(portfolioId) {
  const latest = await PortfolioVersion.findOne({ portfolioId })
    .sort({ versionNumber: -1 })
    .select("snapshot")
    .lean();
  return latest?.snapshot ?? null;
}

async function buildPreRevertBackupSnapshot(portfolioId) {
  const draft = await PortfolioDraft.findOne({ portfolioId });
  if (draft) {
    const snap = extractSnapshotFromDoc(draft);
    if (!snap) return null;
    return {
      ...snap,
      sections: sectionsForVersionSnapshot(draft.sections),
    };
  }
  const published = await Portfolio.findById(portfolioId);
  if (!published) return null;
  const snap = extractSnapshotFromDoc(published);
  if (!snap) return null;
  return {
    ...snap,
    sections: sectionsForVersionSnapshot(published.sections),
  };
}

async function saveSnapshotAsVersionIfNew(portfolioId, ownerId, meta) {
  const currentSnapshot = await buildPreRevertBackupSnapshot(portfolioId);
  if (!currentSnapshot) return null;

  const latestSnapshot = await latestStoredVersionSnapshot(portfolioId);
  if (latestSnapshot && versionSnapshotsEqual(latestSnapshot, currentSnapshot)) {
    return null;
  }

  return insertVersionRecord(portfolioId, ownerId, meta, currentSnapshot);
}

class PreEditVersionError extends Error {
  constructor(message) {
    super(message);
    this.name = "PreEditVersionError";
  }
}

async function maybeSavePreRevertBackup(portfolioId, ownerId) {
  if (!isVersionRevertBackupEnabled()) return null;
  if (!ownerId) {
    throw new VersionRevertBackupError("ownerId is required for revert backup");
  }
  return saveSnapshotAsVersionIfNew(portfolioId, ownerId, { source: "owner" });
}

async function savePreEditVersion(portfolioId, ownerId) {
  if (!isMcpPreEditVersionEnabled()) return null;
  if (!ownerId) {
    throw new PreEditVersionError("ownerId is required for pre-edit backup");
  }
  return saveSnapshotAsVersionIfNew(portfolioId, ownerId, { source: "ai" });
}

function sectionsForVersionSnapshot(sections) {
  return (sections || []).map((s) => ({
    sectionRef: s._id != null ? String(s._id) : "",
    type: s.type,
    order: s.order,
    visible: s.visible !== false,
    data: cloneJson(s.data),
  }));
}

function isValidSectionObjectIdString(value) {
  if (value == null) return false;
  const text = String(value).trim();
  if (!text || !mongoose.Types.ObjectId.isValid(text)) return false;
  return String(new mongoose.Types.ObjectId(text)) === text;
}

function sectionsFromVersionSnapshotForDraft(snapshotSections) {
  const usedIds = new Set();
  return (snapshotSections || []).map((s, index) => {
    const refs = [s.sectionRef, s._id]
      .filter((v) => v != null && String(v).trim() !== "")
      .map((v) => String(v).trim());

    let chosenId = null;
    for (const ref of refs) {
      if (isValidSectionObjectIdString(ref) && !usedIds.has(ref)) {
        chosenId = ref;
        break;
      }
    }

    if (!chosenId) {
      return {
        type: s.type,
        order: s.order ?? index,
        visible: s.visible !== false,
        data: cloneJson(s.data),
      };
    }

    usedIds.add(chosenId);
    return {
      _id: new mongoose.Types.ObjectId(chosenId),
      type: s.type,
      order: s.order ?? index,
      visible: s.visible !== false,
      data: cloneJson(s.data),
    };
  });
}

function legacySectionsFromVersionSnapshotForDraft(snapshotSections) {
  return (snapshotSections || []).map((s, index) => ({
    type: s.type,
    order: s.order ?? index,
    visible: s.visible !== false,
    data: cloneJson(s.data),
  }));
}

async function insertVersionRecord(portfolioId, ownerId, draft, versionSnapshot) {
  for (let attempt = 0; attempt < MAX_PUBLISH_VERSION_RETRIES; attempt += 1) {
    const versionNumber = await getNextVersionNumber(portfolioId);
    try {
      const versionDoc = new PortfolioVersion({
        portfolioId,
        versionNumber,
        publishedAt: new Date(),
        publishedBy: ownerId,
        source: draft.source || "owner",
        snapshot: versionSnapshot,
      });
      await savePortfolioVersionRecord(versionDoc, portfolioId, versionSnapshot);
      return versionNumber;
    } catch (err) {
      if (err.code === 11000 && attempt < MAX_PUBLISH_VERSION_RETRIES - 1) {
        continue;
      }
      throw err;
    }
  }
  throw new Error("Unable to allocate version number");
}

async function getBaselinePortfolioDoc(portfolioId) {
  const draft = await PortfolioDraft.findOne({ portfolioId }).lean();
  if (draft) return draft;
  return Portfolio.findById(portfolioId).lean();
}

function versionValidateErrorPaths(syncError) {
  return syncError?.errors ? Object.keys(syncError.errors) : [];
}

function isSnapshotLayoutModeEnumValidationError(syncError) {
  const err = syncError?.errors?.["snapshot.layoutMode"];
  return Boolean(err && err.kind === "enum");
}

async function mayIgnoreLegacySnapshotLayoutModeEnum(portfolioId, versionSnapshot, syncError) {
  if (!isPortfolioLegacySectionCompatEnabled() || !syncError) {
    return false;
  }
  if (!isSnapshotLayoutModeEnumValidationError(syncError)) {
    return false;
  }
  const otherPaths = versionValidateErrorPaths(syncError).filter(
    (path) => path !== "snapshot.layoutMode"
  );
  if (otherPaths.length > 0) {
    return false;
  }
  const baseline = await getBaselinePortfolioDoc(portfolioId);
  const storedLayout =
    baseline?.layoutMode !== undefined && baseline?.layoutMode !== null && baseline?.layoutMode !== ""
      ? String(baseline.layoutMode).trim()
      : "";
  const snapLayout =
    versionSnapshot?.layoutMode !== undefined && versionSnapshot?.layoutMode !== null
      ? String(versionSnapshot.layoutMode).trim()
      : "";
  if (!isLegacyStoredLayoutMode(storedLayout) || storedLayout !== snapLayout) {
    return false;
  }
  return true;
}

async function savePortfolioVersionRecord(versionDoc, portfolioId, versionSnapshot) {
  const syncError = versionDoc.validateSync();
  if (!syncError) {
    await versionDoc.save();
    return;
  }
  if (await mayIgnoreLegacySnapshotLayoutModeEnum(portfolioId, versionSnapshot, syncError)) {
    await versionDoc.save({ validateBeforeSave: false });
    return;
  }
  throw syncError;
}

async function getBaselineSectionList(portfolioId) {
  const baseline = await getBaselinePortfolioDoc(portfolioId);
  return baseline?.sections || [];
}

async function buildSanitizedUpdate(portfolioId, updates, template, options = {}) {
  const { baseline } = options;
  const baselineSections =
    isPortfolioLegacySectionCompatEnabled() &&
    updates.sections !== undefined &&
    baseline?.sections
      ? baseline.sections
      : undefined;
  const sanitized = {};
  for (const key of EDITABLE_KEYS) {
    if (updates[key] !== undefined) sanitized[key] = updates[key];
  }

  const svc = ps();

  if (sanitized.subUserSettings !== undefined) {
    sanitized.subUserSettings = svc.normalizeSubUserSettings(sanitized.subUserSettings);
  }

  if (sanitized.sections !== undefined) {
    sanitized.sections = svc.normalizeSections(sanitized.sections, {
      template,
      requestedCapability: updates.requestedCapability,
      allowEmpty: true,
      baselineStoredSections: baselineSections,
    });
  }

  if (sanitized.themeId !== undefined) {
    sanitized.themeId = svc.normalizeThemeId(sanitized.themeId, template);
  }
  if (sanitized.themeTokens !== undefined) {
    sanitized.themeTokens = svc.normalizeThemeTokens(sanitized.themeTokens);
  }
  if (sanitized.layoutMode !== undefined) {
    sanitized.layoutMode = svc.normalizeLayoutMode(sanitized.layoutMode, template);
  }
  if (sanitized.pageBannerDefaults !== undefined) {
    sanitized.pageBannerDefaults = svc.normalizePageBannerDefaults(sanitized.pageBannerDefaults);
  }
  if (sanitized.navBrand !== undefined) {
    sanitized.navBrand = svc.normalizeNavBrand(sanitized.navBrand);
  }

  if (sanitized.sections !== undefined && options.allowedNewSectionId != null) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    assertSectionIdsInSectionsUpdate(sanitized.sections, baselineSections, options);
  }

  return sanitized;
}

function validatePreviewForDraftWrite(preview, template, baseline, options = {}) {
  const baselineSections = baseline?.sections || [];
  const legacyCompat = isPortfolioLegacySectionCompatEnabled();
  const updateKeys = options.updateKeys || [];
  const sectionsSupplied = updateKeys.includes("sections");
  const shouldProcessSections =
    preview.sections !== undefined && (!legacyCompat || sectionsSupplied);

  if (shouldProcessSections) {
    assertSectionIdsInSectionsUpdate(preview.sections, baselineSections, options);
    preview.sections = ps().normalizeSections(preview.sections, {
      template,
      allowEmpty: true,
      baselineStoredSections: legacyCompat ? baselineSections : undefined,
    });
    assertSectionIdsInSectionsUpdate(preview.sections, baselineSections, options);
  }

  if (!legacyCompat || sectionsSupplied) {
    const sectionCount = (preview.sections ?? baselineSections).length;
    const maxSections = ps().MAX_PORTFOLIO_SECTIONS;
    if (sectionCount > maxSections) {
      throw portfolioValidationError(`sections exceed the maximum of ${maxSections}`, {
        code: "SECTION_LIMIT_EXCEEDED",
        details: { maxSections, received: sectionCount },
      });
    }
  }

  const probe = new PortfolioDraft({
    portfolioId: preview._id || preview.portfolioId || new mongoose.Types.ObjectId(),
    title: preview.title ?? "",
    slug: preview.slug ?? "",
    visibility: preview.visibility ?? "private",
    hideBranding: Boolean(preview.hideBranding),
    socialLinks: preview.socialLinks ?? {},
    themeId: preview.themeId ?? "",
    themeTokens: preview.themeTokens ?? {},
    layoutMode: preview.layoutMode ?? "auto",
    pageBannerDefaults: preview.pageBannerDefaults ?? {},
    navBrand: preview.navBrand ?? {},
    subUserSettings: preview.subUserSettings ?? {},
    sections:
      !legacyCompat || sectionsSupplied ? preview.sections ?? baselineSections : undefined,
  });

  const draftPaths = PortfolioDraft.schema.paths;
  let syncError = null;
  if (legacyCompat) {
    const pathsToValidate = updateKeys.filter((key) => draftPaths[key]);
    syncError = pathsToValidate.length > 0 ? probe.validateSync(pathsToValidate) : null;
  } else {
    syncError = probe.validateSync();
  }
  if (syncError) {
    throw portfolioValidationError(syncError.message, {
      code: "INVALID_PORTFOLIO_INPUT",
      details: { validation: syncError.errors },
    });
  }
}

async function validatePortfolioMutationInMemory(portfolioId, updates, options = {}) {
  const published = await Portfolio.findById(portfolioId).select("template").lean();
  if (!published) {
    throw portfolioValidationError("Portfolio not found", { code: "NOT_FOUND", status: 404 });
  }
  const baseline = await getBaselinePortfolioDoc(portfolioId);
  const mutationUpdates = await applyPortfolioSettingsValidation(portfolioId, updates, baseline, {
    mcp: Boolean(options.mcp),
  });
  const sanitized = await buildSanitizedUpdate(portfolioId, mutationUpdates, published.template, {
    ...options,
    baseline: isPortfolioLegacySectionCompatEnabled() ? baseline : undefined,
  });
  const preview = {
    ...baseline,
    ...sanitized,
  };
  if (sanitized.sections !== undefined) {
    preview.sections = sanitized.sections;
  }
  validatePreviewForDraftWrite(preview, published.template, baseline, {
    ...options,
    updateKeys: Object.keys(mutationUpdates),
  });
  return mutationUpdates;
}

async function applySanitizedToDraft(draft, sanitized) {
  for (const [key, value] of Object.entries(sanitized)) {
    draft.set(key, value);
  }
  draft.source = draft.source || "owner";
  draft.approvalState = "pending_owner";
  const saveOpts = isPortfolioLegacySectionCompatEnabled()
    ? { validateModifiedOnly: true }
    : undefined;
  return draft.save(saveOpts);
}

function rejectClientDraftMetadata(updates) {
  for (const blocked of CLIENT_BLOCKED_DRAFT_KEYS) {
    if (updates[blocked] !== undefined) {
      const { PortfolioValidationError } = ps();
      throw new PortfolioValidationError(`Cannot set ${blocked} via portfolio update`, {
        code: "READ_ONLY_DRAFT_FIELD",
        details: { field: blocked },
      });
    }
  }
}

async function updateDraftPortfolio(portfolioId, updates, options = {}) {
  const published = await Portfolio.findById(portfolioId).select("template owner");
  if (!published) return null;

  rejectClientDraftMetadata(updates);

  let mutationUpdates = updates;
  if (isPortfolioEditPrevalidationEnabled()) {
    mutationUpdates = await validatePortfolioMutationInMemory(portfolioId, updates, options);
  }

  const baselineForWrite = isPortfolioLegacySectionCompatEnabled()
    ? await getBaselinePortfolioDoc(portfolioId)
    : null;

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const sanitized = await buildSanitizedUpdate(portfolioId, mutationUpdates, published.template, {
    ...options,
    ...(baselineForWrite ? { baseline: baselineForWrite } : {}),
  });
  await applySanitizedToDraft(draft, sanitized);
  if (sanitized.visibility !== undefined) {
    await Portfolio.updateOne({ _id: portfolioId }, { $set: { visibilitySetByOwner: true } });
  }
  return PortfolioDraft.findOne({ portfolioId });
}

async function updateDraftSection(portfolioId, sectionId, data) {
  const published = await Portfolio.findById(portfolioId).select("template");
  if (!published) return null;

  if (isPortfolioEditPrevalidationEnabled()) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    const baselineSection = findSection(baselineSections, sectionId);
    if (!baselineSection) {
      return null;
    }
    ps().validateSectionData(baselineSection.type, data);
  }

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const section = draft.sections.id(sectionId);
  if (!section) return null;

  section.data = ps().validateSectionData(section.type, data);
  draft.approvalState = "pending_owner";
  return draft.save();
}

async function addDraftSection(portfolioId, blockType, data, order, options = {}) {
  const portfolio = await Portfolio.findById(portfolioId).select("template");
  if (!portfolio) return null;

  if (isPortfolioEditPrevalidationEnabled()) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    const previewOrder =
      order === undefined || order === null
        ? baselineSections.reduce((max, s) => Math.max(max, s.order ?? 0), -1) + 1
        : order;
    if (baselineSections.length >= ps().MAX_PORTFOLIO_SECTIONS) {
      throw portfolioValidationError(
        `sections exceed the maximum of ${ps().MAX_PORTFOLIO_SECTIONS}`,
        {
          code: "SECTION_LIMIT_EXCEEDED",
          details: {
            maxSections: ps().MAX_PORTFOLIO_SECTIONS,
            received: baselineSections.length + 1,
          },
        }
      );
    }
    const previewSection = ps().prepareSection(
      { type: blockType, order: previewOrder, data, visible: true },
      previewOrder,
      {
        template: portfolio.template,
        requestedCapability: options.requestedCapability,
      }
    );
    const previewSections = [
      ...baselineSections.map((s) => ({
        _id: s._id,
        type: s.type,
        order: s.order,
        data: s.data,
        visible: s.visible,
      })),
      {
        type: previewSection.type,
        order: previewSection.order,
        data: previewSection.data,
        visible: previewSection.visible,
      },
    ];
    ps().normalizeSections(previewSections, {
      template: portfolio.template,
      allowEmpty: true,
      baselineStoredSections: isPortfolioLegacySectionCompatEnabled()
        ? baselineSections
        : undefined,
    });
  }

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const nextOrder =
    order === undefined || order === null
      ? draft.sections.reduce((max, s) => Math.max(max, s.order), -1) + 1
      : order;

  const section = ps().prepareSection(
    { type: blockType, order: nextOrder, data, visible: true },
    nextOrder,
    {
      template: portfolio.template,
      requestedCapability: options.requestedCapability,
    }
  );

  draft.sections.push(section);
  const baselineSectionsForWrite = isPortfolioLegacySectionCompatEnabled()
    ? await getBaselineSectionList(portfolioId)
    : undefined;
  draft.sections = ps().normalizeSections(draft.sections, {
    template: portfolio.template,
    allowEmpty: true,
    baselineStoredSections: baselineSectionsForWrite,
  });
  draft.approvalState = "pending_owner";
  return draft.save();
}

async function removeDraftSection(portfolioId, sectionId) {
  if (isPortfolioEditPrevalidationEnabled()) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    if (!findSection(baselineSections, sectionId)) return null;
  }

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const sid = String(sectionId);
  const beforeLen = draft.sections.length;
  draft.sections = draft.sections.filter((s) => sectionIdStr(s) !== sid);
  if (draft.sections.length === beforeLen) return null;

  draft.markModified("sections");
  draft.approvalState = "pending_owner";
  return draft.save();
}

async function reorderDraftSections(portfolioId, orderedIds) {
  if (isPortfolioEditPrevalidationEnabled()) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    assertFullSectionReorder(orderedIds, baselineSections);
  }

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const sectionMap = new Map();
  for (const s of draft.sections) {
    sectionMap.set(sectionIdStr(s), s);
  }

  orderedIds.forEach((id, index) => {
    const section = sectionMap.get(String(id));
    if (section) section.order = index;
  });

  draft.sections.sort((a, b) => a.order - b.order);
  draft.approvalState = "pending_owner";
  return draft.save();
}

async function setDraftSectionVisibility(portfolioId, sectionId, visible) {
  if (isPortfolioEditPrevalidationEnabled()) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    const storedSection = findSection(baselineSections, sectionId);
    if (!storedSection) {
      return null;
    }
    if (
      isPortfolioLegacySectionCompatEnabled() &&
      Boolean(visible) &&
      isStoredLegacySection(storedSection) &&
      storedSection.visible === false
    ) {
      throw legacyCompatError("Cannot show a hidden legacy section", "LEGACY_SECTION_REVEAL", {
        sectionId: String(sectionId),
      });
    }
  } else if (isPortfolioLegacySectionCompatEnabled() && Boolean(visible)) {
    const baselineSections = await getBaselineSectionList(portfolioId);
    const storedSection = findSection(baselineSections, sectionId);
    if (
      storedSection &&
      isStoredLegacySection(storedSection) &&
      storedSection.visible === false
    ) {
      throw legacyCompatError("Cannot show a hidden legacy section", "LEGACY_SECTION_REVEAL", {
        sectionId: String(sectionId),
      });
    }
  }

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const sid = String(sectionId);
  const section = draft.sections.id(sectionId) || draft.sections.find((s) => sectionIdStr(s) === sid);
  if (!section) return null;

  section.visible = Boolean(visible);
  draft.markModified("sections");
  draft.approvalState = "pending_owner";
  return draft.save();
}

async function toggleDraftVisibility(portfolioId) {
  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  draft.visibility = draft.visibility === "public" ? "private" : "public";
  draft.approvalState = "pending_owner";
  await draft.save();
  await Portfolio.updateOne({ _id: portfolioId }, { $set: { visibilitySetByOwner: true } });
  return { _id: portfolioId, visibility: draft.visibility, draft: true };
}

async function toggleDraftBranding(portfolioId) {
  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  draft.hideBranding = !draft.hideBranding;
  draft.approvalState = "pending_owner";
  await draft.save();
  return { _id: portfolioId, hideBranding: draft.hideBranding, draft: true };
}

/** Read-only section list for MCP validation (draft sections when present, else published). */
async function getSectionsForMcpValidation(portfolioId) {
  const ownerView = await getOwnerDraft(portfolioId);
  if (!ownerView) return null;
  if (ownerView.hasDraft && Array.isArray(ownerView.draft?.sections)) {
    return ownerView.draft.sections;
  }
  return ownerView.published?.sections || [];
}

async function getOwnerDraft(portfolioId) {
  const published = await getPublishedPortfolio(portfolioId);
  if (!published) return null;

  const draft = await PortfolioDraft.findOne({ portfolioId }).lean();
  if (!draft) {
    return {
      portfolioId,
      hasDraft: false,
      draft: null,
      published,
    };
  }

  return {
    portfolioId,
    hasDraft: true,
    draft: draftToOwnerView(draft),
    published,
  };
}

async function getNextVersionNumber(portfolioId) {
  const latest = await PortfolioVersion.findOne({ portfolioId })
    .sort({ versionNumber: -1 })
    .select("versionNumber")
    .lean();
  return (latest?.versionNumber || 0) + 1;
}

async function pruneVersions(portfolioId) {
  const versions = await PortfolioVersion.find({ portfolioId })
    .sort({ versionNumber: -1 })
    .select("_id versionNumber")
    .lean();

  if (versions.length <= MAX_VERSIONS_PER_SITE) return;

  let toDelete;
  if (isVersionRestoreStabilityEnabled()) {
    const keepIds = new Set(
      versions.slice(0, MAX_VERSIONS_PER_SITE).map((v) => String(v._id))
    );
    const portfolio = await Portfolio.findById(portfolioId)
      .select("publishedVersionNumber")
      .lean();
    const publishedNumber = portfolio?.publishedVersionNumber;
    if (publishedNumber != null) {
      const publishedRow = versions.find((v) => v.versionNumber === publishedNumber);
      if (publishedRow) {
        keepIds.add(String(publishedRow._id));
      }
    }
    toDelete = versions.filter((v) => !keepIds.has(String(v._id)));
  } else {
    toDelete = versions.slice(MAX_VERSIONS_PER_SITE);
  }

  if (toDelete.length === 0) return;

  const ids = toDelete.map((v) => v._id);
  await PortfolioVersion.deleteMany({ _id: { $in: ids } });
}

function applyDraftSnapshotToPortfolioDocument(portfolio, draft) {
  const snap = extractSnapshotFromDoc(draft);
  portfolio.title = snap.title;
  portfolio.slug = snap.slug || undefined;
  portfolio.visibility = snap.visibility;
  portfolio.hideBranding = snap.hideBranding;
  portfolio.socialLinks = snap.socialLinks;
  portfolio.themeId = snap.themeId;
  portfolio.themeTokens = snap.themeTokens;
  portfolio.layoutMode = snap.layoutMode;
  portfolio.pageBannerDefaults = snap.pageBannerDefaults;
  portfolio.navBrand = snap.navBrand;
  portfolio.subUserSettings = snap.subUserSettings;
  portfolio.sections = snap.sections.map((s) => ({
    _id: s._id,
    type: s.type,
    order: s.order,
    visible: s.visible,
    data: s.data,
  }));
}

async function publishDraft(portfolioId, ownerId) {
  const portfolio = await Portfolio.findById(portfolioId);
  if (!portfolio) return null;

  const draft = await ensureDraft(portfolioId);
  if (!draft) return null;

  const before = portfolio.toObject();
  const wasPrivate = before.visibility !== "public";
  const hadNoPublishedVersion = !before.publishedVersionNumber;
  applyDraftSnapshotToPortfolioDocument(portfolio, draft);

  const versionSnapshot = {
    ...extractSnapshotFromDoc(draft),
    sections: sectionsForVersionSnapshot(draft.sections),
  };

  const ownerChoseVisibility = Boolean(before.visibilitySetByOwner);
  if (wasPrivate && hadNoPublishedVersion && !ownerChoseVisibility) {
    portfolio.visibility = "public";
    draft.visibility = "public";
    if (isVersionRevertBackupEnabled()) {
      versionSnapshot.visibility = "public";
    }
  }

  const saved = await portfolio.save();
  emitProfileChangeFromPublish(before, saved);

  const versionNumber = await insertVersionRecord(portfolioId, ownerId, draft, versionSnapshot);
  saved.publishedVersionNumber = versionNumber;
  await saved.save();

  await pruneVersions(portfolioId);

  if (ps().shouldNotifySitePublished(before, saved) && saved.owner) {
    notifySitePublished({
      ownerId: saved.owner,
      siteId: saved._id,
      publishedAt: new Date(),
    });
  }

  draft.approvalState = "approved";
  await draft.save();

  return {
    portfolio: saved,
    versionNumber,
  };
}

async function recordWriteVersion(portfolioId, ownerId, { source = "ai" } = {}) {
  let doc = await PortfolioDraft.findOne({ portfolioId });
  if (!doc) {
    doc = await Portfolio.findById(portfolioId);
  }
  if (!doc) return null;

  const snap = extractSnapshotFromDoc(doc);
  if (!snap) return null;

  const versionSnapshot = {
    ...snap,
    sections: sectionsForVersionSnapshot(snap.sections),
  };

  const versionNumber = await insertVersionRecord(portfolioId, ownerId, { source }, versionSnapshot);
  await pruneVersions(portfolioId);
  return versionNumber;
}

async function listVersions(portfolioId) {
  const versions = await PortfolioVersion.find({ portfolioId })
    .sort({ versionNumber: -1 })
    .select("versionNumber publishedAt publishedBy source")
    .lean();

  return versions.map((v) => ({
    versionNumber: v.versionNumber,
    publishedAt: v.publishedAt,
    source: v.source,
  }));
}

async function getVersionSnapshot(portfolioId, versionNumber) {
  const version = await PortfolioVersion.findOne({
    portfolioId,
    versionNumber: Number(versionNumber),
  }).lean();
  if (!version) return null;

  return {
    versionNumber: version.versionNumber,
    publishedAt: version.publishedAt,
    source: version.source,
    snapshot: version.snapshot,
  };
}

async function revertVersionToDraft(portfolioId, versionNumber, ownerId = null) {
  const targetVersionNumber = isVersionRevertBackupEnabled()
    ? parseStrictRevertVersionNumber(versionNumber)
    : Number(versionNumber);
  if (isVersionRevertBackupEnabled() && targetVersionNumber === null) {
    throw new VersionRevertBackupError("versionNumber must be a positive integer");
  }

  const version = await PortfolioVersion.findOne({
    portfolioId,
    versionNumber: targetVersionNumber,
  }).lean();
  if (!version) return null;

  let previousVersionNumber;
  if (isVersionRevertBackupEnabled()) {
    try {
      previousVersionNumber = await maybeSavePreRevertBackup(portfolioId, ownerId);
    } catch (_err) {
      throw new VersionRevertBackupError("Unable to save pre-revert backup");
    }
  }

  let draft = await PortfolioDraft.findOne({ portfolioId });
  const snap = version.snapshot;

  if (!draft) {
    draft = new PortfolioDraft({
      portfolioId,
      source: "owner",
      approvalState: "pending_owner",
    });
  }

  draft.title = snap.title || "";
  draft.slug = snap.slug || "";
  draft.visibility = snap.visibility || "private";
  draft.hideBranding = Boolean(snap.hideBranding);
  draft.socialLinks = cloneJson(snap.socialLinks);
  draft.themeId = snap.themeId || "";
  draft.themeTokens = cloneJson(snap.themeTokens);
  draft.layoutMode = snap.layoutMode || "auto";
  draft.pageBannerDefaults = cloneJson(snap.pageBannerDefaults);
  draft.navBrand = cloneJson(snap.navBrand);
  draft.subUserSettings = cloneJson(snap.subUserSettings);
  draft.sections = isVersionRestoreStabilityEnabled()
    ? sectionsFromVersionSnapshotForDraft(snap.sections)
    : legacySectionsFromVersionSnapshotForDraft(snap.sections);
  draft.source = "owner";
  draft.approvalState = "pending_owner";

  await draft.save();

  const result = {
    draft: draftToOwnerView(draft),
    revertedFromVersion: version.versionNumber,
    note:
      "Revert loads the version into the working draft only. POST /:id/publish to make it live.",
  };
  if (isVersionRevertBackupEnabled() && previousVersionNumber != null) {
    result.previousVersionNumber = previousVersionNumber;
  }
  return result;
}

function draftMutationPortfolioResponse(draft) {
  const plain = ps().plainPortfolio(draft);
  return {
    _id: plain.portfolioId,
    title: plain.title,
    slug: plain.slug,
    visibility: plain.visibility,
    hideBranding: plain.hideBranding,
    socialLinks: plain.socialLinks,
    themeId: plain.themeId,
    themeTokens: plain.themeTokens,
    layoutMode: plain.layoutMode,
    pageBannerDefaults: plain.pageBannerDefaults,
    navBrand: plain.navBrand,
    subUserSettings: plain.subUserSettings,
    sections: plain.sections,
    draftMode: true,
    hasUnpublishedDraft: true,
    workingDraft: draftToOwnerView(draft),
  };
}

module.exports = {
  extractSnapshotFromDoc,
  MAX_VERSIONS_PER_SITE,
  ensureDraft,
  ensureDraftForSource,
  applyExternalDraftSource,
  draftToOwnerView,
  updateDraftPortfolio,
  updateDraftSection,
  addDraftSection,
  removeDraftSection,
  reorderDraftSections,
  setDraftSectionVisibility,
  toggleDraftVisibility,
  toggleDraftBranding,
  getOwnerDraft,
  getSectionsForMcpValidation,
  getBaselinePortfolioDoc,
  validatePortfolioMutationInMemory,
  publishDraft,
  recordWriteVersion,
  listVersions,
  getVersionSnapshot,
  revertVersionToDraft,
  VersionRevertBackupError,
  PreEditVersionError,
  savePreEditVersion,
  draftMutationPortfolioResponse,
  deleteDraftAndVersionsForSite,
  insertVersionRecord,
  getSitePublishState,
};