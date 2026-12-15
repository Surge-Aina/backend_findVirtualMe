const mongoose = require("mongoose");
const mainBaseline = require("../agentPortfolioGenerator.mainBaseline");
const {
  buildFallbackDraft,
  buildUserContext,
  generateAgentPortfolioFromPrompt,
  isBareCredentialQualifier,
} = require("../agentPortfolioGenerator.service");

jest.mock("../portfolio.service", () => {
  const actual = jest.requireActual("../portfolio.service");
  const mockMongoose = jest.requireActual("mongoose");
  return {
    ...actual,
    createAgentPortfolio: jest.fn(async (ownerId, fields) => ({
      _id: new mockMongoose.Types.ObjectId(),
      owner: ownerId,
      ...fields,
    })),
  };
});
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

function namedContextUser(contextName, goal) {
  const ctx = contextForGoal(contextName, goal);
  return {
    firstName: ctx.firstName,
    lastName: ctx.lastName,
    email: ctx.email,
    businessName: ctx.businessName,
    goal: ctx.goal,
    industry: ctx.industry,
  };
}

async function namedDraftViaGenerate(prompt, contextName, goal) {
  const result = await generateAgentPortfolioFromPrompt(
    new mongoose.Types.ObjectId(),
    namedContextUser(contextName, goal),
    { prompt }
  );
  return draftSnapshotShape({
    title: result.portfolio.title,
    sections: result.portfolio.sections,
  });
}

describe("agentPortfolioGenerator snapshot parity vs main 7a2a922", () => {
  const savedOpenAi = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
  });

  afterAll(() => {
    if (savedOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedOpenAi;
  });

  it("allows only explicit named-profile services diffs from main 7a2a922 code", async () => {
    const failures = [];
    for (const prompt of SNAPSHOT_PROMPTS) {
      const key = promptKey(prompt);
      for (const contextName of ["profile_business", "profile_person"]) {
        for (const { label, goal } of SNAPSHOT_GOAL_VARIANTS) {
          const userContext = buildUserContext(contextForGoal(contextName, goal));
          const expected = draftSnapshotShape(
            mainBaseline.buildFallbackDraft(prompt, userContext, {})
          );
          const actual = await namedDraftViaGenerate(prompt, contextName, goal);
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

  it("never emits generic placeholder service titles on any path", async () => {
    for (const prompt of SNAPSHOT_PROMPTS) {
      for (const contextName of ["no_profile", "profile_business", "profile_person"]) {
        for (const { label, goal } of SNAPSHOT_GOAL_VARIANTS) {
          let shape;
          if (contextName === "no_profile") {
            shape = draftSnapshotShape(
              buildFallbackDraft(prompt, buildUserContext(contextForGoal(contextName, goal)), {})
            );
          } else {
            shape = await namedDraftViaGenerate(prompt, contextName, goal);
          }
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