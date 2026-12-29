const { assertPublicSlug } = require("./siteSettingsValidation");

function draftSnapshotFields(draft) {
  if (!draft) return null;
  const visibility = draft.visibility || "private";
  const slug = typeof draft.slug === "string" ? draft.slug.trim() : "";
  return { slug, visibility };
}

function computeDraftReadinessContext(portfolio, draft) {
  const publishedVersionNumber = portfolio.publishedVersionNumber;
  const visibilitySetByOwner = Boolean(portfolio.visibilitySetByOwner);
  const hadNoPublishedVersion = !publishedVersionNumber;

  let slug =
    typeof portfolio.slug === "string" ? portfolio.slug.trim() : "";
  let visibility = portfolio.visibility || "private";

  if (draft) {
    const snap = draftSnapshotFields(draft);
    if (snap) {
      slug = snap.slug;
      visibility = snap.visibility;
    }
  }

  const portfolioVisibility = portfolio.visibility || "private";
  const portfolioWasPrivate = portfolioVisibility !== "public";
  const firstPublishWillMakePublic =
    Boolean(draft) &&
    portfolioWasPrivate &&
    hadNoPublishedVersion &&
    !visibilitySetByOwner;

  const effectiveVisibility = firstPublishWillMakePublic ? "public" : visibility;

  return {
    slug,
    visibility,
    effectiveVisibility,
    visibilitySetByOwner,
    publishedVersionNumber,
    firstPublishWillMakePublic,
    usesDraft: Boolean(draft),
  };
}

function slugIsValidForReadiness(slug) {
  try {
    assertPublicSlug(slug);
    return true;
  } catch (_err) {
    return false;
  }
}

function visibilityReadinessCheck(ctx) {
  if (ctx.firstPublishWillMakePublic) {
    return {
      ok: true,
      severity: "info",
      hint: "First publish will make this site public.",
    };
  }
  if (ctx.effectiveVisibility === "public") {
    return {
      ok: true,
      severity: "info",
      hint: "Site visibility is public.",
    };
  }
  return {
    ok: false,
    severity: "warning",
    hint: "Site is private; set visibility to public when ready to launch.",
  };
}

module.exports = {
  computeDraftReadinessContext,
  slugIsValidForReadiness,
  visibilityReadinessCheck,
  draftSnapshotFields,
};