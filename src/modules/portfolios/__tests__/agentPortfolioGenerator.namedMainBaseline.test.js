const mainBaseline = require("../agentPortfolioGenerator.mainBaseline");
const {
  buildFallbackDraft,
  buildUserContext,
} = require("../agentPortfolioGenerator.service");
const { SNAPSHOT_CONTEXTS, draftSnapshotShape } = require("./generatorSnapshotMatrix");

const ELECTRICIAN_PROMPT =
  "Electrician for panel upgrades, rewiring and EV charger installation, licensed and insured";

describe("agentPortfolioGenerator named profile matches main 7a2a922 baseline", () => {
  it.each([
    ["profile_business", SNAPSHOT_CONTEXTS.profile_business],
    ["profile_person", SNAPSHOT_CONTEXTS.profile_person],
  ])("electrician prompt with %s context", (_label, profile) => {
    const userContext = buildUserContext(profile);
    const expected = draftSnapshotShape(
      mainBaseline.buildFallbackDraft(ELECTRICIAN_PROMPT, userContext, {})
    );
    const actual = draftSnapshotShape(
      buildFallbackDraft(ELECTRICIAN_PROMPT, userContext, {})
    );
    expect(actual).toEqual(expected);
    const summary = actual.summary;
    expect(String(summary?.bio || "").toLowerCase()).toMatch(/licensed/);
  });
});