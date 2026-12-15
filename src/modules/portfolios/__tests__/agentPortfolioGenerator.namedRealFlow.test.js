const mongoose = require("mongoose");
const mainBaseline = require("../agentPortfolioGenerator.mainBaseline");
const {
  generateAgentPortfolioFromPrompt,
  buildUserContext,
  isGenericPlaceholderServiceTitle,
} = require("../agentPortfolioGenerator.service");
const {
  SNAPSHOT_CONTEXTS,
  SNAPSHOT_GOAL_VARIANTS,
  contextForGoal,
  draftSnapshotShape,
  collectDiffPaths,
  isServicesSectionDiffPath,
  promptKey,
} = require("./generatorSnapshotMatrix");

const allowlistNamed = require("./fixtures/generatorNamedSnapshotAllowlist.json");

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

const NAMED_REAL_FLOW_PROMPTS = [
  "Local business website",
  "Yoga studio offering hatha, vinyasa and prenatal classes, Mon-Sat 7am – 9pm, Denver",
  "Local photography studio offering portraits, event coverage and family sessions.",
  "Wedding photographer",
  "Create a website for my local cleaning company",
  "Create a website for my handyman and local repair business",
];

function contextUser(contextName, goal) {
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

async function generateNamedShape(prompt, contextName, goal) {
  const user = contextUser(contextName, goal);
  const result = await generateAgentPortfolioFromPrompt(new mongoose.Types.ObjectId(), user, {
    prompt,
  });
  expect(result.source).toBe("fallback");
  return draftSnapshotShape({
    title: result.portfolio.title,
    sections: result.portfolio.sections,
  });
}

describe("agentPortfolioGenerator named real flow (fallback composer)", () => {
  const savedOpenAi = process.env.OPENAI_API_KEY;

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
  });

  afterAll(() => {
    if (savedOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedOpenAi;
  });

  it.each(
    NAMED_REAL_FLOW_PROMPTS.flatMap((prompt) =>
      ["profile_business", "profile_person"].flatMap((contextName) =>
        SNAPSHOT_GOAL_VARIANTS.map(({ label, goal }) => [prompt, contextName, label, goal])
      )
    )
  )(
    "generateAgentPortfolioFromPrompt %s (%s, %s)",
    async (prompt, contextName, _goalLabel, goal) => {
      const key = promptKey(prompt);
      const expected = draftSnapshotShape(
        mainBaseline.buildFallbackDraft(prompt, buildUserContext(contextForGoal(contextName, goal)), {})
      );
      const actual = await generateNamedShape(prompt, contextName, goal);
      const diffPaths = collectDiffPaths(expected, actual);
      const allowed = new Set(
        allowlistNamed.pathsByPromptContextKey?.[`${key}:${contextName}`] || []
      );
      const unexpected = diffPaths.filter((path) => !allowed.has(path));
      expect(unexpected).toEqual([]);
      expect(diffPaths.every((path) => isServicesSectionDiffPath(path))).toBe(true);

      for (const title of actual.serviceTitles || []) {
        expect(isGenericPlaceholderServiceTitle(title)).toBe(false);
      }
    }
  );
});