const mongoose = require("mongoose");
const portfolioService = require("../portfolios/portfolio.service");

function buildMcpDraftWriteContext(auth, siteId) {
  const authType = auth.authType === "oauth" ? "oauth" : "api_key";
  return {
    ownerId: auth.user._id,
    siteId: String(siteId),
    draftSource: authType === "oauth" ? "ai" : "api",
    fromMcpTool: true,
  };
}

/**
 * @param {{ notFound: () => Error, internal?: (message: string) => Error }} errors
 */
async function assertMcpOwnedSite({ ownerId, siteId, onlySiteId, errors }) {
  if (onlySiteId && String(siteId) !== String(onlySiteId)) {
    throw errors.notFound();
  }
  if (!mongoose.isValidObjectId(siteId)) {
    throw errors.notFound();
  }
  const owned = await portfolioService.assertPortfolioOwner(siteId, ownerId);
  if (!owned.ok) {
    throw errors.notFound();
  }
}

/**
 * @param {{ internal: (message: string) => Error }} errors
 */
async function ensureMcpDraftAfterValidation(siteId, draftSource, portfolioDraftService, errors) {
  await portfolioDraftService.ensureDraftForSource(siteId, draftSource);
  const ownerDraft = await portfolioDraftService.getOwnerDraft(siteId);
  if (!ownerDraft?.hasDraft) {
    throw errors.internal("Could not load site draft");
  }
  return ownerDraft.draft;
}

async function recordMcpDraftVersion(ctx, portfolioDraftService) {
  const versionNumber = await portfolioDraftService.recordWriteVersion(ctx.siteId, ctx.ownerId, {
    source: "ai",
  });
  return versionNumber ?? undefined;
}

module.exports = {
  buildMcpDraftWriteContext,
  assertMcpOwnedSite,
  ensureMcpDraftAfterValidation,
  recordMcpDraftVersion,
};