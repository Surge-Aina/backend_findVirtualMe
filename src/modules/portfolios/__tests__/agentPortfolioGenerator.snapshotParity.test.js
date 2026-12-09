const mainBaseline = require("../agentPortfolioGenerator.mainBaseline");
const {
  buildFallbackDraft,
  buildUserContext,
  isBareCredentialQualifier,
} = require("../agentPortfolioGenerator.service");
const allowlistDoc = require("./fixtures/generatorNoNameSnapshotAllowlist.json");
const {
  SNAPSHOT_PROMPTS,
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
  it("matches main 7a2a922 code for named profile contexts", () => {
    const failures = [];
    for (const prompt of SNAPSHOT_PROMPTS) {
      const key = promptKey(prompt);
      for (const contextName of ["profile_business", "profile_person"]) {
        const userContext = buildUserContext(SNAPSHOT_CONTEXTS[contextName]);
        const expected = draftSnapshotShape(
          mainBaseline.buildFallbackDraft(prompt, userContext, {})
        );
        const actual = draftSnapshotShape(buildFallbackDraft(prompt, userContext, {}));
        const diffPaths = collectDiffPaths(expected, actual);
        if (diffPaths.length) {
          failures.push({ key, contextName, prompt, diffPaths });
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("allows only explicit no_profile diffs from main 7a2a922 code", () => {
    const failures = [];
    for (const prompt of SNAPSHOT_PROMPTS) {
      const key = promptKey(prompt);
      const userContext = buildUserContext(SNAPSHOT_CONTEXTS.no_profile);
      const expected = draftSnapshotShape(mainBaseline.buildFallbackDraft(prompt, userContext, {}));
      const actual = draftSnapshotShape(buildFallbackDraft(prompt, userContext, {}));
      const diffPaths = collectDiffPaths(expected, actual);
      const allowed = new Set(allowedNoNamePaths(key));
      const unexpected = diffPaths.filter((path) => !allowed.has(path));
      if (unexpected.length) {
        failures.push({ key, prompt, unexpected, diffPaths });
      }
    }
    expect(failures).toEqual([]);
  });

  it("no_profile service items are never bare credential qualifiers", () => {
    for (const prompt of SNAPSHOT_PROMPTS) {
      const draft = buildFallbackDraft(
        prompt,
        buildUserContext(SNAPSHOT_CONTEXTS.no_profile),
        {}
      );
      const services = draft.sections.find((section) => section.type === "services");
      if (!services || !Array.isArray(services.data?.items)) continue;
      for (const item of services.data.items) {
        expect(isBareCredentialQualifier(item?.title)).toBe(false);
      }
    }
  });

  it("taglines do not repeat site title on no_profile drafts", () => {
    for (const prompt of SNAPSHOT_PROMPTS) {
      const draft = buildFallbackDraft(
        prompt,
        buildUserContext(SNAPSHOT_CONTEXTS.no_profile),
        {}
      );
      const shape = draftSnapshotShape(draft);
      const title = String(shape.title || "").trim().toLowerCase();
      if (!title) continue;
      for (const field of [shape.hero?.subtitle, shape.summary?.title]) {
        const value = String(field || "").trim().toLowerCase();
        if (value && value === title) {
          throw new Error(`Tagline repeated title for prompt: ${prompt}`);
        }
      }
    }
  });
});