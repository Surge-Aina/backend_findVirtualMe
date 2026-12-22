const mongoose = require("mongoose");
const Portfolio = require("./models/Portfolio");
const portfolioService = require("./portfolio.service");
const portfolioDraftService = require("./portfolioDraft.service");
const { comparePortfolioSnapshots } = require("./versionDiff.service");
const { assertFeatureVersionDiffEnabled } = require("../../shared/config/featureVersionDiff");

class VersionDiffError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "VersionDiffError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function assertPortfolioAccess(siteId, ownerId, { isAdmin = false, user = null } = {}) {
  if (!mongoose.isValidObjectId(siteId)) {
    throw new VersionDiffError(404, "not_found", "Portfolio not found");
  }
  const owned = await portfolioService.assertPortfolioOwner(siteId, ownerId, { isAdmin, user });
  if (!owned.ok) {
    const status = owned.status === 403 ? 404 : owned.status || 404;
    throw new VersionDiffError(status, "not_found", "Portfolio not found");
  }
}

async function resolveComparableSnapshot(siteId, ref) {
  const raw = String(ref || "draft").trim().toLowerCase();
  if (raw === "draft") {
    const detail = await portfolioDraftService.getOwnerDraft(siteId);
    if (!detail) return null;
    const doc = detail.hasDraft ? detail.draft : detail.published;
    const snapshot = portfolioDraftService.extractSnapshotFromDoc(doc);
    if (!snapshot) return null;
    return { ref: "draft", versionNumber: undefined, snapshot };
  }
  if (raw === "published") {
    const portfolio = await Portfolio.findById(siteId);
    if (!portfolio) return null;
    const snapshot = portfolioDraftService.extractSnapshotFromDoc(portfolio);
    if (!snapshot) return null;
    return { ref: "published", versionNumber: undefined, snapshot };
  }
  const versionNumber = Number(raw);
  if (!Number.isFinite(versionNumber) || versionNumber < 1) {
    throw new VersionDiffError(400, "validation_error", "against must be draft, published, or a version number", {
      field: "against",
    });
  }
  const version = await portfolioDraftService.getVersionSnapshot(siteId, versionNumber);
  if (!version) return null;
  return { ref: String(versionNumber), versionNumber, snapshot: version.snapshot };
}

function parseVersionNumber(versionNumber) {
  const parsed = Number(versionNumber);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new VersionDiffError(400, "validation_error", "versionNumber must be a positive integer", {
      field: "versionNumber",
    });
  }
  return parsed;
}

async function getPortfolioVersion({ ownerId, siteId, versionNumber, isAdmin = false, user = null }) {
  assertFeatureVersionDiffEnabled();
  await assertPortfolioAccess(siteId, ownerId, { isAdmin, user });
  const parsed = parseVersionNumber(versionNumber);
  const version = await portfolioDraftService.getVersionSnapshot(siteId, parsed);
  if (!version) {
    throw new VersionDiffError(404, "not_found", "Version not found");
  }
  return {
    siteId: String(siteId),
    versionNumber: version.versionNumber,
    publishedAt: version.publishedAt,
    source: version.source,
    snapshot: version.snapshot,
  };
}

async function diffPortfolioVersions({
  ownerId,
  siteId,
  versionNumber,
  against = "draft",
  isAdmin = false,
  user = null,
}) {
  assertFeatureVersionDiffEnabled();
  await assertPortfolioAccess(siteId, ownerId, { isAdmin, user });
  const parsed = parseVersionNumber(versionNumber);
  const fromVersion = await portfolioDraftService.getVersionSnapshot(siteId, parsed);
  if (!fromVersion) {
    throw new VersionDiffError(404, "not_found", "Version not found");
  }
  const toResolved = await resolveComparableSnapshot(siteId, against);
  if (!toResolved) {
    throw new VersionDiffError(404, "not_found", "Comparison target not found");
  }
  return comparePortfolioSnapshots(fromVersion.snapshot, toResolved.snapshot, {
    siteId,
    from: { ref: String(parsed), versionNumber: parsed },
    to: { ref: toResolved.ref, versionNumber: toResolved.versionNumber },
  });
}

module.exports = {
  VersionDiffError,
  getPortfolioVersion,
  diffPortfolioVersions,
  resolveComparableSnapshot,
};