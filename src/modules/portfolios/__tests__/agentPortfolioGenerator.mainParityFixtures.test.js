const {
  buildFallbackDraft,
  buildUserContext,
} = require("../agentPortfolioGenerator.service");

const EMPTY_OWNER = {
  firstName: "",
  lastName: "",
  email: "",
  goal: "grow-business",
  industry: "other",
};

function sectionTypes(draft) {
  return draft.sections.map((section) => section.type);
}

function heroSummaryTagline(draft) {
  const hero = draft.sections.find((entry) => entry.type === "hero");
  const summary = draft.sections.find((entry) => entry.type === "summary");
  return {
    heroSubtitle: hero?.data?.subtitle,
    summaryTitle: summary?.data?.title,
  };
}

const MAIN_PARITY_FIXTURES = [
  {
    name: "yoga studio keeps team and projects like main",
    prompt:
      "Yoga studio offering hatha, vinyasa and prenatal classes, Mon-Sat 7am – 9pm, Denver",
    userContext: { ...EMPTY_OWNER, industry: "health-fitness" },
    mustIncludeSections: ["hero", "services", "team", "projects"],
    expectedSiteName: "Yoga Studio",
  },
  {
    name: "profile bakery does not leak prompt salon name in taglines",
    prompt: "Website for a hair salon called Glow Hair Lounge",
    userContext: {
      ...EMPTY_OWNER,
      businessName: "Demo Crumb Bakery",
      industry: "food-bakery",
    },
    expectedSiteName: "Demo Crumb Bakery",
    expectedHeroSubtitle: "Salon",
    expectedSummaryTitle: "Salon",
    taglineMustNotMatch: /Glow Hair Lounge/i,
  },
  {
    name: "profile bakery does not leak grooming studio name in taglines",
    prompt: "Dog grooming studio offering baths, haircuts and nail trims",
    userContext: {
      ...EMPTY_OWNER,
      businessName: "Demo Crumb Bakery",
      industry: "food-bakery",
    },
    expectedSiteName: "Demo Crumb Bakery",
    expectedHeroSubtitle: "Pet grooming",
    expectedSummaryTitle: "Pet grooming",
    taglineMustNotMatch: /Dog Grooming Studio/i,
  },
  {
    name: "downtown hair salon keeps locality in public titles",
    prompt: "Website for my downtown hair salon — cuts, color, and styling.",
    userContext: { ...EMPTY_OWNER, industry: "beauty-wellness" },
    expectedSiteName: "Downtown Hair Salon",
    expectedHeroTitle: "Downtown Hair Salon",
    expectedSummaryName: "Downtown Hair Salon",
    heroDescriptionMustMatch: /At Downtown Hair Salon/i,
  },
  {
    name: "named owner keeps profile over industry site title (plumber)",
    prompt:
      "Local plumber for burst pipes, drain clearing and water heater installs, Mon-Sat 7am–8pm, Phoenix",
    userContext: {
      firstName: "Priya",
      lastName: "Shah",
      email: "priya@example.com",
      goal: "grow-business",
      industry: "home-services",
    },
    expectedSiteName: "Priya Shah",
  },
  {
    name: "named owner keeps profile over industry site title (real estate)",
    prompt:
      "Real estate agent helping buyers and sellers with home valuations and buyer tours",
    userContext: {
      firstName: "Priya",
      lastName: "Shah",
      email: "priya@example.com",
      goal: "grow-business",
      industry: "other",
    },
    expectedSiteName: "Priya Shah",
    mustIncludeSections: ["projects"],
  },
  {
    name: "named owner keeps profile over industry site title (accountant)",
    prompt: "CPA firm for tax preparation, bookkeeping and payroll support",
    userContext: {
      firstName: "Priya",
      lastName: "Shah",
      email: "priya@example.com",
      goal: "grow-business",
      industry: "other",
    },
    expectedSiteName: "Priya Shah",
  },
  {
    name: "named owner keeps profile over industry site title (electrician)",
    prompt:
      "Electrician for panel upgrades, rewiring and EV charger installation, licensed and insured",
    userContext: {
      firstName: "Priya",
      lastName: "Shah",
      email: "priya@example.com",
      goal: "grow-business",
      industry: "home-services",
    },
    expectedSiteName: "Priya Shah",
  },
  {
    name: "named owner keeps profile over industry site title (wedding planner)",
    prompt:
      "Wedding planner for full coordination, day-of management and vendor referrals",
    userContext: {
      firstName: "Priya",
      lastName: "Shah",
      email: "priya@example.com",
      goal: "grow-business",
      industry: "other",
    },
    expectedSiteName: "Priya Shah",
  },
  {
    name: "empty owner still uses industry site title for nail salon",
    prompt: "Nail salon offering manicures, pedicures, gel nails and nail art",
    userContext: { ...EMPTY_OWNER, industry: "beauty-wellness" },
    expectedSiteName: "Nail Salon",
    mustIncludeSections: ["hero", "services"],
  },
];

describe("agentPortfolioGenerator main parity fixtures", () => {
  it.each(MAIN_PARITY_FIXTURES.map((fixture) => [fixture.name, fixture]))(
    "%s",
    (_name, fixture) => {
      const draft = buildFallbackDraft(
        fixture.prompt,
        buildUserContext(fixture.userContext),
        {}
      );

      if (fixture.expectedSiteName) {
        expect(draft.title).toBe(fixture.expectedSiteName);
      }
      if (fixture.expectedHeroTitle) {
        const hero = draft.sections.find((entry) => entry.type === "hero");
        expect(hero?.data?.title).toBe(fixture.expectedHeroTitle);
      }
      if (fixture.expectedSummaryName) {
        const summary = draft.sections.find((entry) => entry.type === "summary");
        expect(summary?.data?.name).toBe(fixture.expectedSummaryName);
      }
      if (fixture.expectedHeroSubtitle || fixture.expectedSummaryTitle) {
        const { heroSubtitle, summaryTitle } = heroSummaryTagline(draft);
        if (fixture.expectedHeroSubtitle) {
          expect(heroSubtitle).toBe(fixture.expectedHeroSubtitle);
        }
        if (fixture.expectedSummaryTitle) {
          expect(summaryTitle).toBe(fixture.expectedSummaryTitle);
        }
      }
      if (fixture.taglineMustNotMatch) {
        const { heroSubtitle, summaryTitle } = heroSummaryTagline(draft);
        expect(String(heroSubtitle || "")).not.toMatch(fixture.taglineMustNotMatch);
        expect(String(summaryTitle || "")).not.toMatch(fixture.taglineMustNotMatch);
      }
      if (fixture.heroDescriptionMustMatch) {
        const hero = draft.sections.find((entry) => entry.type === "hero");
        expect(String(hero?.data?.description || "")).toMatch(fixture.heroDescriptionMustMatch);
      }
      if (fixture.mustIncludeSections) {
        const types = sectionTypes(draft);
        for (const sectionType of fixture.mustIncludeSections) {
          expect(types).toContain(sectionType);
        }
      }
    }
  );
});