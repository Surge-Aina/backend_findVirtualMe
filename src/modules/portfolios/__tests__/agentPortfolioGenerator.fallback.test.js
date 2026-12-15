const {
  buildFallbackDraft,
  buildUserContext,
  normalizeGeneratedDraft,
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
    expect(summary.data.name).toBe("Sam Owner");
    expect(summary.data.bio).not.toMatch(/Built from the prompt/i);
    expect(summary.data.summary).not.toMatch(/\bother\b portfolio/i);
    expect(summary.data.email).toBe("");
    expect(summary.data.phone).toBe("");

    const hero = draft.sections.find((s) => s.type === "hero");
    expect(hero.data.subtitle).toBe("");
    expect(hero.data.phoneNumber).toBe("");
    expect(hero.data.badge2Text).not.toBe("grow-business");

    const services = draft.sections.find((s) => s.type === "services");
    if (services) {
      expect(services.data.sectionIntro).toBe("");
      expect(services.data.items.some((i) => i.title === "Core service")).toBe(false);
    }
    expect(draft.title).toBe("Sam Owner");
  });

  it("names bakery services from prompt specifics like sourdough and custom cakes", () => {
    const userContext = buildUserContext({
      firstName: "Demo",
      lastName: "Baker",
      goal: "grow-business",
      industry: "food-bakery",
      businessName: "Demo Crumb Bakery",
      skills: ["Sourdough", "Custom birthday cakes", "Catering"],
    });
    const prompt =
      "Bakery website with sourdough, custom birthday cakes, and catering for events.";
    const draft = buildFallbackDraft(prompt, userContext, {});
    const hero = draft.sections.find((s) => s.type === "hero");
    const heroDescription = String(hero.data.description || "").trim();
    expect(heroDescription).toMatch(/sourdough/i);
    expect(heroDescription).not.toMatch(/food\s*&\s*bakery/i);
    const services = draft.sections.find((s) => s.type === "services");
    const titles = services.data.items.map((i) => i.title);
    expect(titles.join(" ").toLowerCase()).toMatch(/sourdough/);
    expect(titles.join(" ").toLowerCase()).toMatch(/custom birthday cakes/);
    expect(titles.filter((t) => /cater/i.test(t))).toHaveLength(1);
    expect(titles.join(" ")).not.toMatch(/website with/i);
    const descriptions = services.data.items.map((i) => String(i.description || "").trim());
    expect(new Set(descriptions).size).toBe(descriptions.length);
    const featureSets = services.data.items.map((i) =>
      JSON.stringify((i.features || []).slice().sort())
    );
    expect(new Set(featureSets).size).toBe(featureSets.length);
    expect(hero.data.subtitle).toMatch(/sourdough/i);
    expect(String(hero.data.subtitle || "")).not.toMatch(/Demo Crumb Bakery\s*—/);
    expect(JSON.stringify(draft)).not.toMatch(/primary offer/i);
    expect(JSON.stringify(draft)).not.toMatch(/highlighted by the prompt/i);
  });

  it("parses salon service lists and avoids leaking the full prompt as a business name", () => {
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "beauty-wellness",
    });
    const prompt = "Website for my downtown hair salon — cuts, color, and styling.";
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    const titles = services.data.items.map((item) => item.title);
    expect(titles.map((t) => t.toLowerCase())).toEqual(
      expect.arrayContaining(["haircuts", "hair color", "styling"])
    );
    const blob = JSON.stringify(services.data);
    expect(blob).not.toMatch(/website for my downtown hair salon/i);
    expect(blob).not.toMatch(/signature offering tailored to website/i);
  });

  it("uses pet grooming services instead of consulting for a grooming studio prompt", () => {
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const prompt = "Local dog grooming studio serving our neighborhood.";
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    const titles = (services?.data?.items || []).map((item) => item.title);
    expect(titles).toEqual(expect.arrayContaining(["Full grooming", "Add-on services"]));
    expect(JSON.stringify(draft)).not.toMatch(/consulting|advisory/i);
  });

  it("parses Pune bakery comma prompt with hours and distinct salon bullets", () => {
    const bakeryPrompt =
      "sourdough bread, custom birthday cakes and event catering, Tue–Sun 9am – 7pm, Pune";
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "food-bakery",
    });
    const draft = buildFallbackDraft(bakeryPrompt, userContext, {});
    const types = draft.sections.map((section) => section.type);
    expect(types).toEqual(expect.arrayContaining(["hero", "services", "hours"]));
    expect(types).not.toContain("projects");
    const services = draft.sections.find((s) => s.type === "services");
    expect(services.data.items.map((item) => item.title)).toEqual([
      "Sourdough bread",
      "Custom birthday cakes",
      "Event catering",
    ]);
    const featureSets = services.data.items.map((item) => JSON.stringify(item.features));
    expect(new Set(featureSets).size).toBe(featureSets.length);
    const hours = draft.sections.find((s) => s.type === "hours");
    expect(hours.data.weekdaysLabel).toBe("Tue–Sun");
    expect(hours.data.weekdays).toBe("9am – 7pm");
    const summary = draft.sections.find((s) => s.type === "summary");
    const hero = draft.sections.find((s) => s.type === "hero");
    const publicCopy = JSON.stringify({ summary: summary.data, hero: hero.data });
    expect(publicCopy).not.toMatch(/Pune/i);
    expect(summary.data.title).not.toMatch(/7pm/i);
    expect(summary.data.bio).not.toMatch(/7pm|Pune/i);

    const openHoursPrompt =
      "sourdough bread, custom birthday cakes and event catering, open Tue–Sun 9am – 7pm, Pune";
    const withOpen = buildFallbackDraft(openHoursPrompt, userContext, {});
    const openHours = withOpen.sections.find((s) => s.type === "hours");
    expect(openHours.data.weekdaysLabel).toBe("Tue–Sun");
    expect(openHours.data.weekdays).toBe("9am – 7pm");

    const salonPrompt = "Website for my downtown hair salon — cuts, color, and styling.";
    const salonDraft = buildFallbackDraft(salonPrompt, userContext, {});
    const salonServices = salonDraft.sections.find((s) => s.type === "services");
    const salonBullets = salonServices.data.items.map((item) => item.features);
    expect(salonBullets[0]).toEqual(["Walk-ins welcome", "Consultation included", "Fresh finish"]);
    expect(salonBullets[1]).toEqual(["Color matching", "Gloss treatments", "Gentle formulas"]);
    expect(salonBullets[2]).toEqual(["Event styling", "Blowouts", "Special occasions"]);
  });

  it("parses salon em-dash service list without leading and or duplicate styling", () => {
    const prompt = "Website for my downtown hair salon — cuts, color, and styling.";
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    expect(services.data.items.map((item) => item.title)).toEqual([
      "Haircuts",
      "Hair color",
      "Styling",
    ]);
    const hero = draft.sections.find((s) => s.type === "hero");
    expect(hero.data.description).toBe(
      "At Alex Owner, we specialize in haircuts, hair color, and styling."
    );
  });

  it("parses restaurant with-list services without splitting hyphenated dine-in", () => {
    const prompt = "Restaurant website with dine-in, takeout, and weekend brunch.";
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    expect(services.data.items.map((item) => item.title)).toEqual([
      "Dine-in",
      "Takeout",
      "Weekend brunch",
    ]);
    const hero = draft.sections.find((s) => s.type === "hero");
    expect(hero.data.description).toBe(
      "At Alex Owner, we specialize in dine-in, takeout, and weekend brunch."
    );
  });

  it("treats bistro prompts as local business with hero and services, not prompt-quoted projects", () => {
    const prompt = "Website for a family bistro - dine-in and takeout";
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const draft = buildFallbackDraft(prompt, userContext, {});
    const types = draft.sections.map((section) => section.type);
    expect(types).toContain("hero");
    expect(types).toContain("services");
    expect(types).not.toContain("projects");
    const blob = JSON.stringify(draft);
    expect(blob).not.toMatch(/aligned with the prompt/i);
    expect(blob).not.toMatch(/Website for a family bistro/i);
    const services = draft.sections.find((s) => s.type === "services");
    expect(services.data.items.length).toBeGreaterThan(0);
  });

  const emptyOwnerContext = () =>
    buildUserContext({
      firstName: "",
      lastName: "",
      email: "",
      goal: "grow-business",
      industry: "other",
    });

  function assertPublicTitlesAvoidPlaceholder(draft) {
    expect(String(draft.title || "")).not.toMatch(/Your Name/i);
    const hero = draft.sections.find((s) => s.type === "hero");
    const summary = draft.sections.find((s) => s.type === "summary");
    expect(String(hero?.data?.title || "")).not.toMatch(/Your Name/i);
    expect(String(summary?.data?.name || "")).not.toMatch(/Your Name/i);
  }

  it.each([
    ["restaurant", "Restaurant website with dine-in, takeout, and weekend brunch.", "Restaurant"],
    [
      "bakery",
      "Bakery website with sourdough, custom birthday cakes, and catering for events.",
      "Bakery",
    ],
    [
      "landscaping",
      "Landscaping company for lawn care, garden maintenance, and seasonal cleanups.",
      "Landscaping",
    ],
    ["generic local site", "Local business website", "Business portfolio"],
  ])(
    "uses prompt-derived public titles when profile name is missing (%s)",
    (_label, prompt, expectedTitle) => {
      const draft = buildFallbackDraft(prompt, emptyOwnerContext(), {});
      assertPublicTitlesAvoidPlaceholder(draft);
      const hero = draft.sections.find((s) => s.type === "hero");
      const summary = draft.sections.find((s) => s.type === "summary");
      if (_label === "generic local site") {
        expect(draft.title).toBe("Local Business");
        expect(hero.data.title).toBe("Local Business");
        expect(summary.data.name).toBe("Local Business");
        return;
      }
      expect(draft.title).toBe(expectedTitle);
      expect(hero.data.title).toBe(expectedTitle);
      expect(summary.data.name).toBe(expectedTitle);
    }
  );

  it("rejects salon website phrasing as a business name", () => {
    const prompt =
      "Salon website for a local hair salon offering haircuts, color and nails";
    const draft = buildFallbackDraft(prompt, emptyOwnerContext(), {});
    assertPublicTitlesAvoidPlaceholder(draft);
    const blob = JSON.stringify(draft);
    expect(blob).not.toMatch(/For A Local Hair Salon/i);
    expect(draft.title).toBe("Hair Salon");
  });

  it("omits placeholder Your Name from service copy when profile name is missing", () => {
    const prompt = "Website for my downtown hair salon — cuts, color, and styling.";
    const userContext = buildUserContext({
      firstName: "",
      lastName: "",
      email: "",
      goal: "grow-business",
      industry: "other",
    });
    const draft = buildFallbackDraft(prompt, userContext, {});
    const hero = draft.sections.find((s) => s.type === "hero");
    expect(hero.data.description).toMatch(
      /specialize in haircuts, hair color, and styling\.$/
    );
    expect(hero.data.description).not.toMatch(/Your Name/i);
    const services = draft.sections.find((s) => s.type === "services");
    expect(
      services.data.items.every((item) => !String(item.description || "").includes("Your Name"))
    ).toBe(true);
  });

  it("builds fallback for landscaping website without crashing", () => {
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const prompt =
      "Landscaping company for lawn care, garden maintenance, and seasonal cleanups.";
    expect(() => buildFallbackDraft(prompt, userContext, {})).not.toThrow();
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    expect(services.data.items.length).toBeGreaterThan(0);
    expect(
      services.data.items.every((item) => String(item.title || "").trim().length > 0)
    ).toBe(true);
  });

  it("builds fallback for grooming studio without invented service items", () => {
    const userContext = buildUserContext({
      firstName: "Alex",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const prompt = "Local dog grooming studio serving our neighborhood.";
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    expect((services?.data?.items || []).map((item) => item.title)).toEqual(
      expect.arrayContaining(["Full grooming", "Add-on services"])
    );
  });

  it("uses businessName and parses hours from the prompt for local business", () => {
    const userContext = buildUserContext({
      firstName: "Demo",
      lastName: "Baker",
      goal: "grow-business",
      industry: "food-bakery",
      businessName: "Demo Crumb Bakery 3",
      skills: ["Baking", "Custom cakes", "Catering"],
    });
    const prompt =
      "Bakery website for Demo Crumb Bakery 3. Open Tue–Sun 9am–7pm. We offer catering.";
  const draft = buildFallbackDraft(prompt, userContext, {});
    expect(draft.title).toBe("Demo Crumb Bakery 3");
    const summary = draft.sections.find((s) => s.type === "summary");
    expect(summary.data.name).toBe("Demo Crumb Bakery 3");
    expect(summary.data.summary).not.toMatch(/^other\b/i);
    const hero = draft.sections.find((s) => s.type === "hero");
    expect(hero.data.title).toBe("Demo Crumb Bakery 3");
    expect(String(hero.data.subtitle || "")).toMatch(/bakery|catering/i);
    expect(hero.data.badge2Text).toBe("Food & Bakery");
    const hours = draft.sections.find((s) => s.type === "hours");
    expect(hours?.data?.weekdaysLabel).toMatch(/Tue/i);
    expect(hours?.data?.weekdays).toMatch(/9am/i);
    expect(String(hours?.data?.weekdays || "")).not.toMatch(/Tue/i);
  });

  it("filters denied blocks but keeps business sections in model-shaped local drafts", () => {
    const userContext = buildUserContext({
      firstName: "Sam",
      lastName: "Owner",
      goal: "grow-business",
      industry: "other",
    });
    const prompt = "Neighborhood cafe and local coffee shop website";
    const draft = normalizeGeneratedDraft(
      {
        title: "Sam Owner",
        sections: [
          { type: "summary", data: { name: "Sam Owner" } },
          { type: "hours", data: { items: [] } },
          { type: "bookingRequest", data: {} },
          { type: "testimonials", data: { items: [] } },
          { type: "projects", data: { items: [] } },
          { type: "videoEmbed", data: { videoUrl: "https://youtu.be/x" } },
          { type: "dashboardChart", data: {} },
          { type: "caseStudy", data: {} },
          { type: "contact", data: { email: "sam@example.test" } },
        ],
      },
      prompt,
      userContext,
      {}
    );
    const types = draft.sections.map((section) => section.type);
    expect(types).toEqual(
      expect.arrayContaining(["summary", "hours", "bookingRequest", "testimonials", "contact"])
    );
    expect(types).not.toContain("projects");
    expect(types).not.toContain("videoEmbed");
    expect(types).not.toContain("dashboardChart");
    expect(types).not.toContain("caseStudy");
  });

  it("uses bakery service copy without quoting the prompt", () => {
    const userContext = buildUserContext({
      firstName: "Demo",
      lastName: "Crumb Bakery",
      goal: "grow-business",
      industry: "food",
    });
    const prompt =
      "Bakery website with sourdough, custom cakes, and catering for events.";
    const draft = buildFallbackDraft(prompt, userContext, { title: "Demo Crumb Bakery 2" });
    expect(draft.title).toBe("Demo Crumb Bakery");
    const services = draft.sections.find((s) => s.type === "services");
    expect(JSON.stringify(services.data)).not.toMatch(/inspired by/i);
    expect(services.data.items[0].title).toMatch(/sourdough/i);
  });

  it("uses prompt offerings for anonymous electrician uplift when goal is not grow-business", () => {
    const prompt =
      "Electrician for panel upgrades, rewiring and EV charger installation, licensed and insured";
    const userContext = buildUserContext({
      firstName: "",
      lastName: "",
      email: "",
      goal: "find-job",
      industry: "other",
    });
    const draft = buildFallbackDraft(prompt, userContext, {});
    const services = draft.sections.find((s) => s.type === "services");
    const titles = services.data.items.map((item) => item.title);
    expect(titles).toEqual(
      expect.arrayContaining(["Panel Upgrades", "Rewiring", "Ev Charger Installation"])
    );
    expect(titles).not.toContain("Consulting");
    expect(titles).not.toContain("Advisory");
    const summary = draft.sections.find((s) => s.type === "summary");
    expect(summary.data.bio).toMatch(/panel upgrades/i);
    expect(summary.data.bio).not.toMatch(/Welcome — explore our services/i);
  });
});