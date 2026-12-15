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

const NO_OWNER_PROFILE = { firstName: "", lastName: "", email: "" };

function buildDraft(prompt, overrides = {}) {
  return buildFallbackDraft(
    prompt,
    buildUserContext({ ...BASE_USER, ...NO_OWNER_PROFILE, ...overrides }),
    {}
  );
}

function serviceTitles(draft) {
  const section = draft.sections.find((entry) => entry.type === "services");
  return (section?.data?.items || []).map((item) => item.title);
}

function heroCopy(draft) {
  const hero = draft.sections.find((entry) => entry.type === "hero");
  const summary = draft.sections.find((entry) => entry.type === "summary");
  return [
    hero?.data?.name,
    hero?.data?.title,
    hero?.data?.description,
    hero?.data?.subtitle,
    summary?.data?.title,
    summary?.data?.bio,
  ]
    .filter(Boolean)
    .join(" ");
}

function heroOfferingCopy(draft) {
  const hero = draft.sections.find((entry) => entry.type === "hero");
  const summary = draft.sections.find((entry) => entry.type === "summary");
  return [hero?.data?.description, hero?.data?.subtitle, summary?.data?.title, summary?.data?.bio]
    .filter(Boolean)
    .join(" ");
}

function hoursData(draft) {
  return draft.sections.find((entry) => entry.type === "hours")?.data || null;
}

const SCHEDULE_LOCATION_RE =
  /\b(open(?:ing)?|pune|mumbai|(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?|weekdays|weekends|\d{1,2}\s*(?:am|pm)|grades?\s+\d+)\b/i;

const OFFERING_LEAK_RE = /\b(website|called|named|create|company|portfolio|offering)\b/i;

function summaryAndTitleCopy(draft) {
  const summary = draft.sections.find((entry) => entry.type === "summary");
  return [
    draft.title,
    summary?.data?.title,
    summary?.data?.bio,
    summary?.data?.name,
  ]
    .filter(Boolean)
    .join(" ");
}

function assertNoOfferingLeak(draft, fixture) {
  const blobs = [
    draft.title,
    ...serviceTitles(draft),
    heroCopy(draft),
    summaryAndTitleCopy(draft),
  ].map((value) => String(value).toLowerCase());

  const offeringCopy = [...serviceTitles(draft), heroOfferingCopy(draft)]
    .map((value) => String(value).toLowerCase())
    .join(" ");

  for (const blob of blobs) {
    expect(blob).not.toMatch(OFFERING_LEAK_RE);
    if (fixture.localIndustryLabel) {
      expect(blob).not.toMatch(
        new RegExp(`local\\s+${fixture.localIndustryLabel}`, "i")
      );
    }
  }

  expect(offeringCopy).not.toMatch(OFFERING_LEAK_RE);
  if (fixture.descriptorPhrase) {
    expect(offeringCopy).not.toContain(String(fixture.descriptorPhrase).toLowerCase());
  }
  if (fixture.localIndustryLabel) {
    expect(offeringCopy).not.toMatch(
      new RegExp(`local\\s+${fixture.localIndustryLabel}`, "i")
    );
  }

  if (fixture.businessName) {
    for (const title of serviceTitles(draft)) {
      expect(String(title).toLowerCase()).not.toContain(
        String(fixture.businessName).toLowerCase()
      );
    }
  }
}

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
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Haircuts", "Hair color", "Styling"],
    expectedSiteName: "Downtown Hair Salon",
    expectHeroAndServices: true,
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
    expectedDraftServices: [],
    expectHeroAndServices: false,
    useDefaults: true,
    expectedHero: {
      title: /Grooming Studio|Dog Grooming/i,
      subtitleMustNotMatch: /^Welcome$/i,
    },
  },
  {
    name: "generic local business website",
    prompt: "Local business website",
    industry: "other",
    expectedServices: ["Everyday services", "Local favorites"],
    expectedDraftServices: [],
    expectHeroAndServices: false,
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
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Hatha classes", "Vinyasa classes", "Prenatal classes"],
    expectedSiteName: "Yoga Studio",
    expectHeroAndServices: true,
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
    expectedServices: ["Sourdough", "Custom birthday cakes", "Event catering"],
  },
  {
    name: "salon called business name only",
    prompt: "Website for a hair salon called Glow Hair Lounge",
    industry: "beauty-wellness",
    expectedServices: ["Cuts & styling", "Color & treatments"],
    expectedDraftServices: [],
    expectHeroAndServices: false,
    useDefaults: true,
    businessName: "Glow Hair Lounge",
    expectedSiteName: "Glow Hair Lounge",
    expectedHero: {
      title: "Glow Hair Lounge",
      subtitle: /Beauty|Salon|Cuts|styling/i,
    },
    descriptorPhrase: "hair salon",
  },
  {
    name: "create website cleaning company descriptor",
    prompt: "Create a website for my local cleaning company",
    industry: "home-services",
    expectedServices: ["Home cleaning", "Deep cleaning", "Move-out cleaning"],
    expectedDraftServices: [],
    expectHeroAndServices: false,
    useDefaults: true,
    descriptorPhrase: "cleaning company",
    localIndustryLabel: "cleaning",
  },
  {
    name: "mobile car detailing em dash list",
    prompt: "Mobile car detailing — interior cleaning, ceramic coating, Sat-Sun 8am-4pm",
    industry: "home-services",
    expectedServices: ["Interior cleaning", "Ceramic coating"],
    descriptorPhrase: "mobile car detailing",
    hours: { weekdaysLabel: "Sat-Sun", weekdays: "8am – 4pm" },
  },
  {
    name: "florist offering with hours",
    prompt:
      "Florist website offering bouquets, wedding flowers and plant delivery, open Mon-Sat 9am-6pm, Mumbai",
    industry: "retail",
    expectedServices: ["Bouquets", "Wedding flowers", "Plant delivery"],
    hours: { weekdaysLabel: "Mon-Sat", weekdays: "9am – 6pm" },
  },
  {
    name: "tutoring math and science",
    prompt: "Tutoring website for math and science, grades 6-12",
    industry: "education",
    expectedServices: ["Math tutoring", "Science tutoring"],
  },
  {
    name: "personal trainer with location and offering list",
    prompt:
      "Personal trainer in Cardiff offering 1:1 sessions, group classes and nutrition plans",
    industry: "health-fitness",
    expectedServices: ["1:1 sessions", "Group classes", "Nutrition plans"],
    descriptorPhrase: "personal trainer",
    localIndustryLabel: "cardiff",
  },
  {
    name: "coffee shop called name em dash menu",
    prompt:
      "Website for my coffee shop called Bean There — espresso, pastries, Wi-Fi, open daily 7am-5pm",
    industry: "restaurant-cafe",
    userContext: { businessName: "Bean There" },
    expectedServices: ["Espresso", "Pastries"],
    businessName: "Bean There",
    expectedSiteName: "Bean There",
    expectedHero: {
      title: "Bean There",
      subtitle: "Espresso and Pastries",
    },
    descriptorPhrase: "coffee shop",
    hours: { weekdaysLabel: "Daily", weekdays: "7am – 5pm" },
  },
  {
    name: "wedding photographer industry only",
    prompt: "Wedding photographer",
    industry: "design",
    expectedServices: ["Wedding photography", "Engagement shoots", "Photo albums"],
    expectedDraftServices: [],
    expectHeroAndServices: false,
    useDefaults: true,
    descriptorPhrase: "wedding photographer",
    expectedSummaryTitle: "Wedding photography",
  },
  {
    name: "physiotherapy clinic for injury list",
    prompt: "Physiotherapy clinic for sports injuries and back pain",
    industry: "health-fitness",
    expectedServices: ["Sports injuries", "Back pain"],
    descriptorPhrase: "physiotherapy clinic",
  },
  {
    name: "bakery called sweet crumbs offering list",
    prompt: "Bakery called Sweet Crumbs offering croissants, sourdough and custom cakes",
    industry: "food-bakery",
    userContext: { firstName: "", lastName: "", businessName: "" },
    expectedServices: ["Croissants", "Sourdough", "Custom cakes"],
    expectedSiteName: "Sweet Crumbs",
    businessName: "Sweet Crumbs",
    expectedHero: {
      title: "Sweet Crumbs",
      subtitle: "Croissants, Sourdough, and Custom cakes",
    },
  },
  {
    name: "bakery named with list boundary",
    prompt: "Bakery named Rose Mill with croissants, sourdough and custom cakes",
    industry: "food-bakery",
    userContext: { firstName: "", lastName: "", businessName: "" },
    expectedServices: ["Croissants", "Sourdough", "Custom cakes"],
    expectedSiteName: "Rose Mill",
    businessName: "Rose Mill",
    expectedHero: {
      title: "Rose Mill",
      subtitle: "Croissants, Sourdough, and Custom cakes",
    },
  },
  {
    name: "bakery called comma specializing list",
    prompt: "Bakery called Golden Loaf, specializing in croissants, sourdough and custom cakes",
    industry: "food-bakery",
    userContext: { firstName: "", lastName: "", businessName: "" },
    expectedServices: ["Croissants", "Sourdough", "Custom cakes"],
    expectedSiteName: "Golden Loaf",
    businessName: "Golden Loaf",
    expectedHero: {
      title: "Golden Loaf",
      subtitle: "Croissants, Sourdough, and Custom cakes",
    },
  },
  {
    name: "bakery crumb and co for weddings and birthdays",
    prompt: "Website for a bakery called Crumb & Co for weddings and birthdays",
    industry: "food-bakery",
    userContext: { firstName: "", lastName: "", businessName: "" },
    expectedServices: ["Weddings", "Birthdays"],
    expectedSiteName: "Crumb & Co",
    businessName: "Crumb & Co",
    expectedHero: {
      title: "Crumb & Co",
      subtitle: "Weddings and Birthdays",
    },
    descriptionMustNotMatch: /\bspecialize in for\b/i,
  },
  {
    name: "dentist named dr smith with whitening",
    prompt: "Website for a dentist named Dr. Smith with teeth whitening",
    industry: "health-fitness",
    userContext: { firstName: "", lastName: "", businessName: "" },
    expectedServices: ["Teeth whitening"],
    expectedSiteName: "Dr. Smith",
    businessName: "Dr. Smith",
    expectedHero: {
      title: "Dr. Smith",
      subtitle: "Teeth whitening",
    },
  },
  {
    name: "SMB fixture plumber emergency list",
    prompt:
      "Local plumber for burst pipes, drain clearing and water heater installs, Mon-Sat 7am–8pm, Phoenix",
    industry: "home-services",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Burst Pipes", "Drain Clearing", "Water Heater Installs"],
    hours: { weekdaysLabel: "Mon-Sat", weekdays: "7am – 8pm" },
    expectedSiteName: "Plumbing Services",
    descriptorPhrase: "local plumber",
  },
  {
    name: "SMB fixture electrician panel and wiring",
    prompt:
      "Electrician for panel upgrades, rewiring and EV charger installation, licensed and insured",
    industry: "home-services",
    expectedServices: ["Panel Upgrades", "Rewiring", "Ev Charger Installation", "Licensed"],
    expectedDraftServices: ["Panel Upgrades", "Rewiring", "Ev Charger Installation"],
    descriptorPhrase: "electrician",
  },
  {
    name: "SMB fixture yoga studio classes and schedule",
    prompt:
      "Yoga studio with beginner flow, power yoga and meditation, Mon-Fri 6am-9pm, Portland",
    industry: "health-fitness",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Beginner Flow", "Power Yoga", "Meditation"],
    hours: { weekdaysLabel: "Mon-Fri", weekdays: "6am – 9pm" },
    expectedSiteName: "Yoga Studio",
    expectHeroAndServices: true,
  },
  {
    name: "SMB fixture nail salon services",
    prompt: "Nail salon offering manicures, pedicures, gel nails and nail art",
    industry: "beauty-wellness",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Manicures", "Pedicures", "Gel Nails", "Nail Art"],
    expectedSiteName: "Nail Salon",
    expectHeroAndServices: true,
  },
  {
    name: "SMB fixture bakery without name comma list",
    prompt: "Artisan breads, cupcakes and custom wedding cakes, Wed-Sun 8am-3pm, Seattle",
    industry: "food-bakery",
    expectedServices: ["Artisan Breads", "Cupcakes", "Custom Wedding Cakes"],
    expectedDraftServices: [],
    expectHeroAndServices: false,
    hours: { weekdaysLabel: "Wed-Sun", weekdays: "8am – 3pm" },
  },
  {
    name: "SMB fixture accountant tax and payroll",
    prompt: "CPA firm for tax preparation, bookkeeping and payroll support",
    industry: "other",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Tax Preparation", "Bookkeeping", "Payroll Support"],
    expectedSiteName: "Accounting Services",
    descriptorPhrase: "cpa firm",
  },
  {
    name: "SMB fixture real estate agent listings",
    prompt:
      "Real estate agent helping buyers and sellers with home valuations and buyer tours",
    industry: "other",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Home Valuations", "Buyer Tours"],
    expectedSiteName: "Real Estate Agent",
    descriptorPhrase: "real estate agent",
  },
  {
    name: "SMB fixture wedding planner coordination",
    prompt:
      "Wedding planner for full coordination, day-of management and vendor referrals",
    industry: "other",
    expectedServices: ["Full Coordination", "Day-of Management", "Vendor Referrals"],
    descriptorPhrase: "wedding planner",
  },
  {
    name: "SMB fixture dentist cleanings and exams",
    prompt: "Family dentist for routine cleanings, exams and fillings",
    industry: "health-fitness",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Routine Cleanings", "Exams", "Fillings"],
    expectedSiteName: "Family Dentistry",
    descriptorPhrase: "family dentist",
  },
  {
    name: "SMB fixture restaurant dine-in hours",
    prompt:
      "Neighborhood restaurant with pasta, wood-fired pizza and weekend brunch, open Tue-Sun 11am-10pm",
    industry: "restaurant-cafe",
    userContext: NO_OWNER_PROFILE,
    expectedServices: ["Pasta", "Wood-fired Pizza", "Weekend brunch"],
    hours: { weekdaysLabel: "Tue-Sun", weekdays: "11am – 10pm" },
    expectedSiteName: "Neighborhood Restaurant",
    heroMustNotMatch: /\bopen\b/i,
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

      const draft = buildDraft(fixture.prompt, {
        industry: fixture.industry,
        ...(fixture.userContext || {}),
      });
      expect(serviceTitles(draft)).toEqual(
        fixture.expectedDraftServices ?? fixture.expectedServices
      );
      if (fixture.expectedSummaryTitle) {
        const summary = draft.sections.find((entry) => entry.type === "summary");
        expect(summary?.data?.title).toBe(fixture.expectedSummaryTitle);
      }
      if (fixture.expectedSiteName) {
        expect(String(draft.title)).toBe(fixture.expectedSiteName);
      }

      if (fixture.expectedHero) {
        const hero = draft.sections.find((entry) => entry.type === "hero");
        if (fixture.expectedHero.title) {
          const title = fixture.expectedHero.title;
          if (title instanceof RegExp) {
            expect(String(hero?.data?.title || "")).toMatch(title);
          } else {
            expect(hero?.data?.title).toBe(title);
          }
        }
        if (fixture.expectedHero.subtitle) {
          const subtitle = fixture.expectedHero.subtitle;
          if (subtitle instanceof RegExp) {
            expect(String(hero?.data?.subtitle || "")).toMatch(subtitle);
          } else {
            expect(hero?.data?.subtitle).toBe(subtitle);
          }
        }
        if (fixture.expectedHero.subtitleMustNotMatch) {
          expect(String(hero?.data?.subtitle || "")).not.toMatch(
            fixture.expectedHero.subtitleMustNotMatch
          );
        }
        expect(String(hero?.data?.title || "")).not.toMatch(/^Welcome$/i);
      }

      if (fixture.descriptionMustNotMatch) {
        const hero = draft.sections.find((entry) => entry.type === "hero");
        expect(String(hero?.data?.description || "")).not.toMatch(
          fixture.descriptionMustNotMatch
        );
      }

      const publicCopy = heroCopy(draft);
      expect(publicCopy).not.toMatch(SCHEDULE_LOCATION_RE);
      assertNoOfferingLeak(draft, fixture);
      if (fixture.heroMustNotMatch) {
        expect(publicCopy).not.toMatch(fixture.heroMustNotMatch);
      }

      if (fixture.expectHeroAndServices !== false) {
        expect(draft.sections.map((section) => section.type)).toEqual(
          expect.arrayContaining(["hero", "services"])
        );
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