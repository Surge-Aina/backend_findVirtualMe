const {
  buildFallbackDraft,
  buildUserContext,
} = require("../agentPortfolioGenerator.service");
const { runOfferingExtractionPipeline } = require("../promptOfferingPipeline");

const BASE_USER = {
  firstName: "Alex",
  lastName: "Owner",
  goal: "grow-business",
  industry: "other",
};

function buildDraft(prompt, overrides = {}) {
  return buildFallbackDraft(prompt, buildUserContext({ ...BASE_USER, ...overrides }), {});
}

function serviceTitles(draft) {
  const section = draft.sections.find((entry) => entry.type === "services");
  return (section?.data?.items || []).map((item) => item.title);
}

function heroCopy(draft) {
  const hero = draft.sections.find((entry) => entry.type === "hero");
  const summary = draft.sections.find((entry) => entry.type === "summary");
  return [
    hero?.data?.title,
    hero?.data?.description,
    hero?.data?.subtitle,
    summary?.data?.title,
    summary?.data?.bio,
  ]
    .filter(Boolean)
    .join(" ");
}

function hoursData(draft) {
  return draft.sections.find((entry) => entry.type === "hours")?.data || null;
}

const SCHEDULE_LOCATION_RE =
  /\b(open(?:ing)?|pune|(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?|weekdays|weekends|\d{1,2}\s*(?:am|pm))\b/i;
const PROMPT_PHRASING_RE =
  /\b(website for|company for|offering|landscaping company|local business website)\b/i;

const FIXTURES = [
  {
    name: "bakery with open hours and Pune",
    prompt:
      "Bakery with sourdough bread, custom birthday cakes and event catering, open Tue–Sun 9am – 7pm, Pune",
    industry: "food-bakery",
    expectedServices: ["Sourdough bread", "Custom birthday cakes", "Event catering"],
    hours: { weekdaysLabel: "Tue–Sun", weekdays: "9am – 7pm" },
    heroMustNotMatch: /\bopen\b/i,
  },
  {
    name: "bakery comma list without bakery-with or open",
    prompt:
      "sourdough bread, custom birthday cakes and event catering, Tue–Sun 9am – 7pm, Pune",
    industry: "food-bakery",
    expectedServices: ["Sourdough bread", "Custom birthday cakes", "Event catering"],
    hours: { weekdaysLabel: "Tue–Sun", weekdays: "9am – 7pm" },
  },
  {
    name: "landscaping company for list",
    prompt:
      "Landscaping company for lawn care, garden maintenance, and seasonal cleanups.",
    industry: "home-services",
    expectedServices: ["Lawn care", "Garden maintenance", "Seasonal cleanups"],
  },
  {
    name: "salon em-dash list",
    prompt: "Website for my downtown hair salon — cuts, color, and styling.",
    industry: "beauty-wellness",
    expectedServices: ["Haircuts", "Hair color", "Styling"],
  },
  {
    name: "salon offering list with nails",
    prompt:
      "Website for a local hair salon offering haircuts, color and nails.",
    industry: "beauty-wellness",
    expectedServices: ["Haircuts", "Hair color", "Nail services"],
  },
  {
    name: "restaurant with-list",
    prompt: "Restaurant website with dine-in, takeout, and weekend brunch.",
    industry: "restaurant-cafe",
    expectedServices: ["Dine-in", "Takeout", "Weekend brunch"],
  },
  {
    name: "bistro spaced-dash list",
    prompt: "Local bistro - dine-in and takeout",
    industry: "restaurant-cafe",
    expectedServices: ["Dine-in", "Takeout"],
  },
  {
    name: "dog grooming studio defaults",
    prompt: "Local dog grooming studio serving our neighborhood.",
    industry: "other",
    expectedServices: ["Full grooming", "Add-on services"],
    useDefaults: true,
  },
  {
    name: "generic local business website",
    prompt: "Local business website",
    industry: "other",
    expectedServices: ["Everyday services", "Local favorites"],
    useDefaults: true,
  },
  {
    name: "plumber with hours tail",
    prompt: "Plumber for emergency repairs, drain cleaning and water heater service, Mon-Fri 8am-6pm, Austin",
    industry: "home-services",
    expectedServices: ["Emergency repairs", "Drain cleaning", "Water heater service"],
    hours: { weekdaysLabel: "Mon-Fri", weekdays: "8am – 6pm" },
  },
  {
    name: "yoga studio offering classes",
    prompt:
      "Yoga studio offering hatha, vinyasa and prenatal classes, Mon-Sat 7am – 9pm, Denver",
    industry: "health-fitness",
    expectedServices: ["Hatha classes", "Vinyasa classes", "Prenatal classes"],
  },
  {
    name: "photography studio offering list",
    prompt:
      "Local photography studio offering portraits, event coverage and family sessions.",
    industry: "design",
    expectedServices: ["Portraits", "Event Coverage", "Family Sessions"],
  },
  {
    name: "dentist offering list",
    prompt:
      "Family dentist offering cleanings, cosmetic dentistry and emergency visits.",
    industry: "other",
    expectedServices: ["Cleanings", "Cosmetic Dentistry", "Emergency Visits"],
  },
  {
    name: "bakery website with list",
    prompt:
      "Bakery website with sourdough, custom birthday cakes, and catering for events.",
    industry: "food-bakery",
    expectedServices: ["Sourdough bread", "Custom birthday cakes", "Event catering"],
  },
];

describe("prompt offering extraction fixtures", () => {
  it.each(FIXTURES.map((fixture) => [fixture.name, fixture]))(
    "%s",
    (_name, fixture) => {
      const pipelineTitles = runOfferingExtractionPipeline(fixture.prompt);
      if (!fixture.useDefaults) {
        expect(pipelineTitles).toEqual(fixture.expectedServices);
      }

      const draft = buildDraft(fixture.prompt, { industry: fixture.industry });
      expect(serviceTitles(draft)).toEqual(fixture.expectedServices);

      const publicCopy = heroCopy(draft);
      expect(publicCopy).not.toMatch(SCHEDULE_LOCATION_RE);
      expect(publicCopy).not.toMatch(PROMPT_PHRASING_RE);
      if (fixture.heroMustNotMatch) {
        expect(publicCopy).not.toMatch(fixture.heroMustNotMatch);
      }

      if (fixture.hours) {
        const hours = hoursData(draft);
        expect(hours).not.toBeNull();
        expect(hours.weekdaysLabel).toBe(fixture.hours.weekdaysLabel);
        expect(hours.weekdays).toBe(fixture.hours.weekdays);
      }
    }
  );
});