const Portfolio = require("../portfolios/models/Portfolio");
const {
  assertPortfolioMutationAccess,
} = require("../account-teams/accountAccess.service");
const { readLegacyPortfolioById } = require("../../../scripts/migratePortfolios");
const mongoose = require("mongoose");

async function assertLegacyPortfolioOwner(portfolioId, userId) {
  const legacy = await readLegacyPortfolioById(portfolioId);
  if (!legacy) {
    return { ok: false, status: 404, error: "Portfolio not found" };
  }
  if (legacy.owner?.toString() !== userId.toString()) {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  return { ok: true };
}

function normalizePortfolioRefs(portfolios = []) {
  return (Array.isArray(portfolios) ? portfolios : [])
    .map((p) => {
      if (!p?.id || !p?.type) return null;
      let id = p.id;
      if (mongoose.Types.ObjectId.isValid(p.id)) {
        id = new mongoose.Types.ObjectId(p.id);
      }
      return { id, type: p.type };
    })
    .filter(Boolean);
}

async function assertLegalWriteForPortfolios(user, portfolios = []) {
  const refs = normalizePortfolioRefs(portfolios);
  if (refs.length === 0) {
    return { ok: true };
  }

  const userId = user?._id || user?.id;
  if (!userId) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  for (const ref of refs) {
    const access = await assertPortfolioMutationAccess(ref.id, user);
    if (access && !access.ok) {
      if (access.status === 404) {
        const legacyAccess = await assertLegacyPortfolioOwner(ref.id, userId);
        if (!legacyAccess.ok) {
          return legacyAccess;
        }
        continue;
      }
      return { ok: false, status: access.status, error: access.error };
    }
    if (access === null) {
      const doc = await Portfolio.findById(ref.id).select("owner").lean();
      if (!doc) {
        const legacyAccess = await assertLegacyPortfolioOwner(ref.id, userId);
        if (!legacyAccess.ok) {
          return legacyAccess;
        }
        continue;
      }
      if (doc.owner?.toString() !== userId.toString()) {
        return { ok: false, status: 403, error: "Forbidden" };
      }
    }
  }

  return { ok: true };
}

module.exports = {
  normalizePortfolioRefs,
  assertLegalWriteForPortfolios,
};