const mainBaseline = require("../agentPortfolioGenerator.mainBaseline");
const {
  buildFallbackDraft,
  buildUserContext,
} = require("../agentPortfolioGenerator.service");
const mainSnapshots = require("./fixtures/agentPortfolioGenerator.mainSnapshots.json");
const allowlistDoc = require("./fixtures/generatorNoNameSnapshotAllowlist.json");
const {
  SNAPSHOT_CONTEXTS,
  promptKey,
  draftSnapshotShape,
  collectDiffPaths,
} = require("./generatorSnapshotMatrix");

function allowedNoNamePaths(promptKeyValue) {
  const scoped = allowlistDoc.pathsByPromptKey?.[promptKeyValue];
  if (Array.isArray(scoped)) return scoped;
  return [];
}

describe("agentPortfolioGenerator snapshot parity vs main 7a2a922", () => {
  it("matches recorded main outputs for named profile contexts", () => {
    const failures = [];
    for (const entry of Object.values(mainSnapshots.entries)) {
      const key = promptKey(entry.prompt);
      for (const contextName of ["profile_business", "profile_person"]) {
        const userContext = buildUserContext(SNAPSHOT_CONTEXTS[contextName]);
        const expected = draftSnapshotShape(
          mainBaseline.buildFallbackDraft(entry.prompt, userContext, {})
        );
        const actual = draftSnapshotShape(
          buildFallbackDraft(entry.prompt, userContext, {})
        );
        const diffPaths = collectDiffPaths(expected, actual);
        if (diffPaths.length) {
          failures.push({ key, contextName, prompt: entry.prompt, diffPaths });
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("allows only explicit no_profile diffs from main", () => {
    const failures = [];
    for (const entry of Object.values(mainSnapshots.entries)) {
      const key = promptKey(entry.prompt);
      const expected = entry.contexts.no_profile;
      const actual = draftSnapshotShape(
        buildFallbackDraft(entry.prompt, buildUserContext(SNAPSHOT_CONTEXTS.no_profile), {})
      );
      const diffPaths = collectDiffPaths(expected, actual);
      const allowed = new Set(allowedNoNamePaths(key));
      const unexpected = diffPaths.filter((path) => !allowed.has(path));
      if (unexpected.length) {
        failures.push({ key, prompt: entry.prompt, unexpected, diffPaths });
      }
    }
    expect(failures).toEqual([]);
  });

  it("taglines do not repeat site title on no_profile drafts", () => {
    for (const entry of Object.values(mainSnapshots.entries)) {
      const draft = buildFallbackDraft(
        entry.prompt,
        buildUserContext(SNAPSHOT_CONTEXTS.no_profile),
        {}
      );
      const shape = draftSnapshotShape(draft);
      const title = String(shape.title || "").trim().toLowerCase();
      if (!title) continue;
      for (const field of [shape.hero?.subtitle, shape.summary?.title]) {
        const value = String(field || "").trim().toLowerCase();
        if (value && value === title) {
          throw new Error(`Tagline repeated title for prompt: ${entry.prompt}`);
        }
      }
    }
  });
});