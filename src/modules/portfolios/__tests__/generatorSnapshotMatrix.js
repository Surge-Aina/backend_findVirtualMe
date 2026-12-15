const crypto = require("crypto");

/** Full 44-prompt reviewer matrix (parity: 44 × 3 contexts × 5 goals). */
const SNAPSHOT_PROMPTS = [
  "Bakery with sourdough bread, custom birthday cakes and event catering, open Tue–Sun 9am – 7pm, Pune",
  "sourdough bread, custom birthday cakes and event catering, Tue–Sun 9am – 7pm, Pune",
  "Landscaping company for lawn care, garden maintenance, and seasonal cleanups.",
  "Website for a landscaping company called Green Path offering lawn care, garden maintenance and seasonal cleanups",
  "Website for my downtown hair salon — cuts, color, and styling.",
  "Website for a local hair salon offering haircuts, color and nails.",
  "Restaurant website with dine-in, takeout, and weekend brunch.",
  "Local bistro - dine-in and takeout",
  "Local dog grooming studio serving our neighborhood.",
  "Local business website",
  "Plumber for emergency repairs, drain cleaning and water heater service, Mon-Fri 8am-6pm, Austin",
  "Website for a plumbing company called Pipe Pros offering emergency repairs, drain cleaning and water heater service, Mon-Fri 8am-6pm, Austin",
  "Pipe Pros plumber for burst pipes, drain clearing and water heater installs, Mon-Sat 7am–8pm, Phoenix",
  "Yoga studio offering hatha, vinyasa and prenatal classes, Mon-Sat 7am – 9pm, Denver",
  "Yoga studio website offering hot yoga, restorative yoga and breathwork classes, Mon-Sun 6am–9pm, Austin",
  "Local photography studio offering portraits, event coverage and family sessions.",
  "Family dentist offering cleanings, cosmetic dentistry and emergency visits.",
  "Bakery website with sourdough, custom birthday cakes, and catering for events.",
  "Website for a hair salon called Glow Hair Lounge",
  "Create a website for my local cleaning company",
  "Mobile car detailing — interior cleaning, ceramic coating, Sat-Sun 8am-4pm",
  "Florist website offering bouquets, wedding flowers and plant delivery, open Mon-Sat 9am-6pm, Mumbai",
  "Tutoring website for math and science, grades 6-12",
  "Personal trainer in Cardiff offering 1:1 sessions, group classes and nutrition plans",
  "Website for my coffee shop called Bean There — espresso, pastries, Wi-Fi, open daily 7am-5pm",
  "Wedding photographer",
  "Physiotherapy clinic for sports injuries and back pain",
  "Bakery called Sweet Crumbs offering croissants, sourdough and custom cakes",
  "Bakery named Rose Mill with croissants, sourdough and custom cakes",
  "Bakery called Golden Loaf, specializing in croissants, sourdough and custom cakes",
  "Website for a bakery called Crumb & Co for weddings and birthdays",
  "Website for a dentist named Dr. Smith with teeth whitening",
  "Local plumber for burst pipes, drain clearing and water heater installs, Mon-Sat 7am–8pm, Phoenix",
  "Create a website for my handyman and local repair business",
  "Electrician for panel upgrades, rewiring and EV charger installation, licensed and insured",
  "Yoga studio with beginner flow, power yoga and meditation, Mon-Fri 6am-9pm, Portland",
  "Nail salon offering manicures, pedicures, gel nails and nail art",
  "Artisan breads, cupcakes and custom wedding cakes, Wed-Sun 8am-3pm, Seattle",
  "CPA firm for tax preparation, bookkeeping and payroll support",
  "Real estate agent helping buyers and sellers with home valuations and buyer tours",
  "Wedding planner for full coordination, day-of management and vendor referrals",
  "Family dentist for routine cleanings, exams and fillings",
  "Neighborhood restaurant with pasta, wood-fired pizza and weekend brunch, open Tue-Sun 11am-10pm",
  "Dog grooming studio offering baths, haircuts and nail trims",
];

/** Invented fallback service titles (must never appear on any generator path). */
const GENERIC_SERVICE_PLACEHOLDER_TITLES = [
  "Consulting",
  "Advisory",
  "Everyday services",
  "Local favorites",
];

const SNAPSHOT_GOAL_VARIANTS = [
  { label: "missing_goal", goal: "" },
  { label: "grow_business", goal: "grow-business" },
  { label: "find_job", goal: "find-job" },
  { label: "showcase_work", goal: "showcase-work" },
  { label: "attract_clients", goal: "attract-clients" },
];

/** @deprecated alias */
const SNAPSHOT_NO_NAME_GOAL_VARIANTS = SNAPSHOT_GOAL_VARIANTS;

const SNAPSHOT_CONTEXTS = {
  no_profile: {
    firstName: "",
    lastName: "",
    email: "",
    goal: "grow-business",
    industry: "other",
  },
  profile_business: {
    firstName: "",
    lastName: "",
    email: "",
    businessName: "Demo Crumb Bakery",
    goal: "grow-business",
    industry: "food-bakery",
  },
  profile_person: {
    firstName: "Priya",
    lastName: "Shah",
    email: "priya@example.test",
    goal: "grow-business",
    industry: "other",
  },
};

function promptKey(prompt) {
  return crypto.createHash("sha1").update(prompt).digest("hex").slice(0, 12);
}

function draftSnapshotShape(draft) {
  const hero = draft.sections.find((section) => section.type === "hero");
  const summary = draft.sections.find((section) => section.type === "summary");
  const services = draft.sections.find((section) => section.type === "services");
  return {
    title: draft.title,
    sectionTypes: draft.sections.map((section) => section.type),
    hero: hero
      ? {
          name: hero.data?.name ?? "",
          title: hero.data?.title ?? "",
          subtitle: hero.data?.subtitle ?? "",
          description: hero.data?.description ?? "",
        }
      : null,
    summary: summary
      ? {
          name: summary.data?.name ?? "",
          title: summary.data?.title ?? "",
          bio: summary.data?.bio ?? "",
        }
      : null,
    serviceTitles: (services?.data?.items || []).map((item) => item.title),
  };
}

function collectDiffPaths(expected, actual, prefix = "", out = []) {
  if (expected === actual) return out;
  if (
    expected == null ||
    actual == null ||
    typeof expected !== "object" ||
    typeof actual !== "object" ||
    Array.isArray(expected) !== Array.isArray(actual)
  ) {
    out.push(prefix || "$");
    return out;
  }
  if (Array.isArray(expected)) {
    const max = Math.max(expected.length, actual.length);
    for (let i = 0; i < max; i += 1) {
      collectDiffPaths(expected[i], actual[i], `${prefix}[${i}]`, out);
    }
    return out;
  }
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const key of keys) {
    const next = prefix ? `${prefix}.${key}` : key;
    collectDiffPaths(expected[key], actual[key], next, out);
  }
  return out;
}

function contextForGoal(contextName, goal) {
  return {
    ...SNAPSHOT_CONTEXTS[contextName],
    goal,
  };
}

function noProfileContextForGoal(goal) {
  return contextForGoal("no_profile", goal);
}

function isGenericPlaceholderServiceTitle(title) {
  const normalized = String(title || "").trim();
  if (!normalized) return false;
  if (GENERIC_SERVICE_PLACEHOLDER_TITLES.includes(normalized)) return true;
  if (/^local business services$/i.test(normalized)) return true;
  if (/^residential repairs$/i.test(normalized)) return true;
  if (/^scheduled service$/i.test(normalized)) return true;
  return false;
}

function isServicesSectionDiffPath(path) {
  if (!path) return false;
  if (path === "serviceTitles" || path.startsWith("serviceTitles[")) return true;
  if (path === "sectionTypes" || path.startsWith("sectionTypes[")) return true;
  return false;
}

/** Matches agentPortfolioGenerator noNamePromptWantsAddedHeroServices (parity tests only). */
function snapshotPromptWantsAnonymousUplift(prompt) {
  const lower = String(prompt || "").toLowerCase();
  if (/\bcpa\s+firm\b/.test(lower) || /\baccountant\b/.test(lower)) return true;
  if (/\belectrician\b/.test(lower)) return true;
  if (/\bwedding\s+planner\b/.test(lower)) return true;
  return false;
}

module.exports = {
  SNAPSHOT_PROMPTS,
  SNAPSHOT_CONTEXTS,
  SNAPSHOT_GOAL_VARIANTS,
  SNAPSHOT_NO_NAME_GOAL_VARIANTS,
  GENERIC_SERVICE_PLACEHOLDER_TITLES,
  contextForGoal,
  noProfileContextForGoal,
  isGenericPlaceholderServiceTitle,
  isServicesSectionDiffPath,
  snapshotPromptWantsAnonymousUplift,
  promptKey,
  draftSnapshotShape,
  collectDiffPaths,
};