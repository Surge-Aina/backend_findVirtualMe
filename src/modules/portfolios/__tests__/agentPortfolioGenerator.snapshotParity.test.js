const mainBaseline = require("../agentPortfolioGenerator.mainBaseline");
const {
  buildFallbackDraft,
  buildUserContext,
  isBareCredentialQualifier,
} = require("../agentPortfolioGenerator.service");
const allowlistNoName = require("./fixtures/generatorNoNameSnapshotAllowlist.json");
const allowlistNamed = require("./fixtures/generatorNamedSnapshotAllowlist.json");
const {
  SNAPSHOT_PROMPTS,
  SNAPSHOT_CONTEXTS,
  SNAPSHOT_GOAL_VARIANTS,
  contextForGoal,
  isGenericPlaceholderServiceTitle,
  promptKey,
  draftSnapshotShape,
  collectDiffPaths,
  isServicesSectionDiffPath,
} = require("./generatorSnapshotMatrix");

function allowedNoNamePaths(promptKeyValue) {
  const scoped = allowlistNoName.pathsByPromptKey?.[promptKeyValue];
  if (Array.isArray(scoped)) return scoped;
  return [];
}

function allowedNamedPaths(promptKeyValue, contextName) {
  const scoped =
    allowlistNamed.pathsByPromptContextKey?.[`${promptKeyValue}:${contextName}`];
  if (Array.isArray(scoped)) return scoped;
  return [];
}

describe("agentPortfolioGenerator snapshot parity vs main 7a2a922", () => {
  it("allows only explicit named-profile services diffs from main 7a2a922 code", () => {
    const failures = [];
    for (const prompt of SNAPSHOT_PROMPTS) {
      const key = promptKey(prompt);
      for (const contextName of ["profile_business", "profile_person"]) {
        for (const { label, goal } of SNAPSHOT_GOAL_VARIANTS) {
          const userContext = buildUserContext(contextForGoal(contextName, goal));
          const expected = draftSnapshotShape(
            mainBaseline.buildFallbackDraft(prompt, userContext, {})
          );
          const actual = draftSnapshotShape(buildFallbackDraft(prompt, userContext, {}));
          const diffPaths = collectDiffPaths(expected, actual);
          const allowed = new Set(allowedNamedPaths(key, contextName));
          const unexpected = diffPaths.filter((path) => !allowed.has(path));
          if (unexpected.length) {
            failures.push({ key, contextName, goalVariant: label, prompt, unexpected, diffPaths });
          }
          if (diffPaths.some((path) => !isServicesSectionDiffPath(path))) {
            failures.push({
              key,
              contextName,
              goalVariant: label,
              prompt,
              unexpected: ["non-services diff"],
              diffPaths,
            });
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("allows only explicit no_profile diffs from main 7a2a922 code", () => {
    const failures = [];
    for (const prompt of SNAPSHOT_PROMPTS) {
      const key = promptKey(prompt);
      for (const { label, goal } of SNAPSHOT_GOAL_VARIANTS) {
        const userContext = buildUserContext(contextForGoal("no_profile", goal));
        const expected = draftSnapshotShape(
          mainBaseline.buildFallbackDraft(prompt, userContext, {})
        );
        const actual = draftSnapshotShape(buildFallbackDraft(prompt, userContext, {}));
        const diffPaths = collectDiffPaths(expected, actual);
        const allowed = new Set(allowedNoNamePaths(key));
        const unexpected = diffPaths.filter((path) => !allowed.has(path));
        if (unexpected.length) {
          failures.push({ key, goalVariant: label, prompt, unexpected, diffPaths });
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("never emits generic placeholder service titles on any path", () => {
    for (const prompt of SNAPSHOT_PROMPTS) {
      for (const contextName of ["no_profile", "profile_business", "profile_person"]) {
        for (const { label, goal } of SNAPSHOT_GOAL_VARIANTS) {
          const draft = buildFallbackDraft(
            prompt,
            buildUserContext(contextForGoal(contextName, goal)),
            {}
          );
          const shape = draftSnapshotShape(draft);
          for (const title of shape.serviceTitles || []) {
            if (isGenericPlaceholderServiceTitle(title)) {
              throw new Error(
                `Generic placeholder service "${title}" (${contextName}, ${label}): ${prompt}`
              );
            }
          }
        }
      }
    }
  });

  it("service items are never bare credential qualifiers", () => {
    for (const prompt of SNAPSHOT_PROMPTS) {
      for (const contextName of ["no_profile", "profile_business", "profile_person"]) {
        for (const { goal } of SNAPSHOT_GOAL_VARIANTS) {
          const draft = buildFallbackDraft(
            prompt,
            buildUserContext(contextForGoal(contextName, goal)),
            {}
          );
          const services = draft.sections.find((section) => section.type === "services");
          if (!services || !Array.isArray(services.data?.items)) continue;
          for (const item of services.data.items) {
            expect(isBareCredentialQualifier(item?.title)).toBe(false);
          }
        }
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