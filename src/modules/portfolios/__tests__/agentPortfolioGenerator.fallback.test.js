const {
  buildFallbackDraft,
  buildUserContext,
} = require("../agentPortfolioGenerator.service");

describe("agentPortfolioGenerator fallback draft", () => {
  it("omits prompt text from summary and skips heavy blocks for local business", () => {
    const userContext = buildUserContext({
      firstName: "Sam",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
      email: "you@email.com",
      phone: "+1 (555) 000-0000",
    });
    const draft = buildFallbackDraft(
      "Create a website for my handyman and local repair business",
      userContext,
      {}
    );
    const types = draft.sections.map((s) => s.type);
    expect(types).not.toContain("projects");
    expect(types).not.toContain("videoEmbed");
    expect(types).not.toContain("dashboardChart");
    expect(types).not.toContain("dashboardTable");

    const summary = draft.sections.find((s) => s.type === "summary");
    expect(summary.data.title).toBe("Business portfolio");
    expect(summary.data.bio).not.toMatch(/Built from the prompt/i);
    expect(summary.data.email).toBe("");
    expect(summary.data.phone).toBe("");

    const hero = draft.sections.find((s) => s.type === "hero");
    expect(hero.data.subtitle).toBe("");
    expect(hero.data.phoneNumber).toBe("");
    expect(hero.data.badge2Text).not.toBe("grow-business");

    const services = draft.sections.find((s) => s.type === "services");
    expect(services.data.sectionIntro).toBe("");
    expect(services.data.items.some((i) => i.title === "Core service")).toBe(false);
    expect(draft.title).toBe("Sam Owner");
  });

  it("uses bakery service copy without quoting the prompt", () => {
    const userContext = buildUserContext({
      firstName: "Demo",
      lastName: "Crumb Bakery",
      goal: "grow-business",
      industry: "food",
    });
    const prompt = "Bakery website for my local crumb bakery";
    const draft = buildFallbackDraft(prompt, userContext, { title: "Demo Crumb Bakery 2" });
    expect(draft.title).toBe("Demo Crumb Bakery");
    const services = draft.sections.find((s) => s.type === "services");
    expect(JSON.stringify(services.data)).not.toMatch(/inspired by/i);
    expect(services.data.items[0].title).toMatch(/baked/i);
  });
});