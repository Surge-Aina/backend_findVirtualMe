const crypto = require("crypto");
const OpenAI = require("openai");

const { getBlockTypesForTemplate } = require("./models/blockTypes");
const {
  createAgentPortfolio,
  PortfolioValidationError,
  getClosestKnownBlocks,
} = require("./portfolio.service");

const OPENAI_MODEL = "gpt-4o-mini";
const GENERATION_VERSION = "2026-03-25";
const DEFAULT_THEME = "aurora";
/** Must match keys in frontend `AGENT_THEME_PRESETS` (agentThemeResolver.js). */
const ALLOWED_THEMES = [
  "aurora",
  "clay",
  "forest",
  "midnight",
  "ocean",
  "paper",
  "rose",
  "slate",
  "sunrise",
];
const UNSUPPORTED_HINTS = [
  {
    label: "booking calendar",
    tokens: ["booking", "appointment", "calendar", "schedule"],
    threshold: 2,
  },
  {
    label: "checkout flow",
    tokens: ["checkout", "cart", "payment", "storefront", "ecommerce"],
    threshold: 2,
  },
  {
    label: "user authentication",
    tokens: ["login", "sign up", "signup", "authentication", "account"],
    threshold: 2,
  },
  {
    label: "live chat",
    tokens: ["chat", "messaging", "inbox", "dm"],
    threshold: 2,
  },
];

const BLOCK_DATA_HINTS = {
  hero: {
    description: "Marketing hero/banner for service, studio, or branded portfolio prompts.",
    dataShape: {
      title: "Heading",
      subtitle: "Short supporting statement",
      description: "One short paragraph",
      ctaText: "Primary CTA",
      secondaryButtonText: "Secondary CTA",
      phoneNumber: "",
      imageUrl: "",
      badge1Text: "",
      badge2Text: "",
      badge3Text: "",
    },
  },
  summary: {
    description: "Personal or business summary with identity, role, and overview.",
    dataShape: {
      name: "Name or brand",
      title: "Professional title",
      bio: "Short bio",
      summary: "Short summary paragraph",
      email: "",
      phone: "",
      location: "",
      profileImage: "",
      resumeUrl: "",
    },
  },
  stats: {
    description: "A few metrics, counters, or performance highlights.",
    dataShape: {
      items: [
        { label: "Metric name", value: "42", suffix: "%", description: "Optional context" },
      ],
    },
  },
  services: {
    description: "Offerings, capabilities, or engagement packages.",
    dataShape: {
      sectionTitle: "Services",
      sectionIntro: "One short intro sentence",
      items: [
        {
          title: "Service title",
          description: "One short paragraph",
          features: ["Feature one", "Feature two"],
          bullets: ["Optional bullet"],
          price: "",
          duration: "",
          icon: "",
          image: "",
        },
      ],
    },
  },
  skills: {
    description: "Skills, tools, or areas of expertise.",
    dataShape: {
      items: [
        { name: "Skill", level: "Advanced", category: "Strategy" },
      ],
    },
  },
  experience: {
    description: "Career or project experience timeline.",
    dataShape: {
      items: [
        {
          company: "Company",
          title: "Role",
          location: "",
          startDate: "",
          endDate: "",
          description: "One short paragraph",
          achievements: ["Achievement"],
        },
      ],
    },
  },
  education: {
    description: "Formal education, certifications, or training.",
    dataShape: {
      items: [
        {
          school: "School",
          degree: "Degree",
          fieldOfStudy: "",
          startDate: "",
          endDate: "",
          description: "",
        },
      ],
    },
  },
  projects: {
    description: "Examples of work, case examples, or offerings.",
    dataShape: {
      items: [
        {
          name: "Project name",
          description: "One short paragraph",
          about: "",
          time: "",
          githubUrl: "",
          liveUrl: "",
          link: "",
        },
      ],
    },
  },
  gallery: {
    description: "Visual portfolio, before/after, or image showcase.",
    dataShape: {
      items: [
        { title: "Image caption", image: "https://example.com/image.jpg", description: "" },
      ],
    },
  },
  blog: {
    description: "Writing samples, insights, or article previews.",
    dataShape: {
      posts: [
        { title: "Post title", excerpt: "Short excerpt", slug: "", publishedAt: "" },
      ],
    },
  },
  testimonials: {
    description: "Client or collaborator proof points.",
    dataShape: {
      items: [
        { name: "Client", role: "Role", quote: "Short testimonial" },
      ],
    },
  },
  process: {
    description: "Step-by-step workflow or engagement path.",
    dataShape: {
      steps: [
        { title: "Step one", description: "One short sentence" },
      ],
    },
  },
  contact: {
    description: "Reach-out details and contact form copy.",
    dataShape: {
      title: "Let's connect",
      subtitle: "Short invitation",
      email: "",
      phone: "",
      location: "",
      website: "",
      hours: "",
      note: "",
    },
  },
  hours: {
    description: "Business availability.",
    dataShape: {
      title: "Hours",
      items: [
        { day: "Monday", open: "9:00 AM", close: "5:00 PM" },
      ],
    },
  },
  seo: {
    description: "Search metadata only when the prompt clearly implies discoverability content.",
    dataShape: {
      title: "SEO title",
      description: "SEO description",
      keywords: ["keyword"],
    },
  },
  dashboardChart: {
    description: "Simple metrics chart for analytics/data-science style prompts.",
    dataShape: {
      chartTitle: "Quarterly metrics",
      xAxisLabel: "Quarter",
      yAxisLabel: "Score",
      data: {
        sales: [12, 18, 26, 31],
        revenue: [22, 28, 34, 40],
        xLabels: ["Q1", "Q2", "Q3", "Q4"],
        hiddenPoints: [],
      },
      categories: ["Analysis", "Modeling", "Communication"],
      categoryData: [40, 35, 25],
      isActive: true,
    },
  },
  dashboardTable: {
    description: "Compact structured table for analytics or benchmark summaries.",
    dataShape: {
      tableTitle: "Capability snapshot",
      tableData: [
        { name: "Python", value: 95, percentage: 40, icon: "PY", link: "", buttonText: "" },
      ],
    },
  },
  faq: {
    description: "Frequently asked questions that reduce objections and explain how the work fits.",
    dataShape: {
      sectionTitle: "Frequently asked questions",
      sectionIntro: "Optional short intro",
      items: [
        {
          question: "Common question",
          answer: "Short, clear answer",
        },
      ],
    },
  },
  clientLogos: {
    description: "Logo strip or client cloud for trust, partner proof, or brands worked with.",
    dataShape: {
      sectionTitle: "Trusted by",
      sectionIntro: "Optional short credibility statement",
      items: [
        {
          name: "Client or partner",
          logoUrl: "https://example.com/logo.png",
          url: "",
        },
      ],
    },
  },
  certifications: {
    description: "Licenses, certifications, and credentials separate from formal education.",
    dataShape: {
      sectionTitle: "Certifications",
      items: [
        {
          name: "Certification name",
          issuer: "Issuing organization",
          credentialId: "",
          earnedDate: "",
          expiresDate: "",
          url: "",
        },
      ],
    },
  },
  languages: {
    description: "Spoken languages with proficiency to support international or multilingual positioning.",
    dataShape: {
      sectionTitle: "Languages",
      items: [
        {
          name: "English",
          proficiency: "Native",
        },
      ],
    },
  },
  team: {
    description: "Roster of team members for an agency, studio, or collective portfolio.",
    dataShape: {
      sectionTitle: "Team",
      sectionIntro: "Optional short intro",
      items: [
        {
          name: "Team member",
          role: "Role",
          bio: "Short bio",
          imageUrl: "",
          profileUrl: "",
        },
      ],
    },
  },
  videoEmbed: {
    description: "Featured reel, talk, or walkthrough using an embed URL or hosted video URL.",
    dataShape: {
      sectionTitle: "Featured video",
      title: "Video title",
      description: "Short context for the video",
      provider: "YouTube",
      embedUrl: "https://www.youtube.com/embed/example",
      videoUrl: "",
      posterImageUrl: "",
    },
  },
  caseStudy: {
    description: "Narrative challenge/solution/outcome proof.",
    dataShape: {
      title: "Case study title",
      client: "",
      industry: "",
      challenge: "Problem statement",
      solution: "What was done",
      outcome: "Result",
      metrics: ["Metric"],
      tools: ["Tool"],
      link: "",
    },
  },
};

let openaiClient = null;

function getOpenAIClient() {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!openaiClient) {
    openaiClient = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    });
  }
  return openaiClient;
}

function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hashPrompt(prompt) {
  return crypto.createHash("sha256").update(prompt).digest("hex");
}

function toTitleCase(value) {
  return String(value)
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const PLACEHOLDER_OWNER_NAME_RE = /^your name$/i;

function isPlaceholderOwnerName(name) {
  return PLACEHOLDER_OWNER_NAME_RE.test(cleanString(name));
}

function buildDisplayName(user = {}) {
  const firstName = cleanString(user.firstName);
  const lastName = cleanString(user.lastName);
  const fullName = `${firstName} ${lastName}`.trim();
  return fullName || cleanString(user.name) || cleanString(user.email).split("@")[0] || "Your Name";
}

function resolveOwnerBusinessName(user = {}, payload = {}) {
  return (
    cleanString(payload.businessName) ||
    cleanString(user.businessName) ||
    ""
  );
}

const INDUSTRY_LABELS = {
  tech: "Tech & Software",
  design: "Design & Creative",
  marketing: "Marketing & Communications",
  finance: "Finance",
  education: "Education",
  "food-bakery": "Food & Bakery",
  "restaurant-cafe": "Restaurant & Cafe",
  "beauty-wellness": "Beauty & Wellness",
  "health-fitness": "Health & Fitness",
  "home-services": "Home Services",
  retail: "Retail",
  other: "",
};

function humanizeIndustry(industry) {
  const key = cleanString(industry).toLowerCase();
  if (!key || key === "other") return "";
  if (INDUSTRY_LABELS[key]) return INDUSTRY_LABELS[key];
  return toTitleCase(key.replace(/-/g, " "));
}

function resolvePublicBusinessName(userContext = {}) {
  const business = cleanString(userContext.businessName);
  if (business) return business;
  const name = cleanString(userContext.name);
  if (name && !isPlaceholderOwnerName(name)) return name;
  return "";
}

function buildSpecialtyTaglineFromPrompt(prompt = "", userContext = {}) {
  const offerings = extractServiceOfferingsFromPrompt(prompt);
  if (offerings.length) {
    const slice = offerings.slice(0, 3);
    if (slice.length === 1) return slice[0];
    if (slice.length === 2) return `${slice[0]} and ${slice[1]}`;
    return `${slice.slice(0, -1).join(", ")}, and ${slice[slice.length - 1]}`;
  }
  const skills = (userContext.skills || []).filter(Boolean).slice(0, 3);
  if (skills.length) {
    return `Specializing in ${skills.join(", ")}.`;
  }
  return "";
}

function buildSummaryTagline(userContext = {}, prompt = "") {
  const tagline = cleanString(userContext.tagline);
  if (tagline && !isPromptLeakText(tagline)) return tagline;
  const specialtyTagline = buildSpecialtyTaglineFromPrompt(prompt, userContext);
  if (specialtyTagline) return specialtyTagline;
  const industryLabel = humanizeIndustry(userContext.industry);
  const biz = resolvePublicBusinessName(userContext);
  if (biz && industryLabel) {
    return `${biz} — ${industryLabel}`;
  }
  if (industryLabel) return industryLabel;
  const fromPrompt = extractBusinessHintFromPrompt(prompt);
  if (fromPrompt) return fromPrompt;
  return "";
}

function buildLocalBusinessHeroDescription(prompt = "", userContext = {}) {
  const biz = resolvePublicBusinessName(userContext) || extractBusinessHintFromPrompt(prompt);
  const offerings = extractServiceOfferingsFromPrompt(prompt);
  const proseList = formatOfferingsListForProse(offerings);
  if (biz && proseList) {
    return `At ${biz}, we specialize in ${proseList}.`;
  }
  if (proseList) {
    return `We specialize in ${proseList}.`;
  }
  const industryLabel = inferIndustryLabelFromPrompt(prompt) || humanizeIndustry(userContext.industry);
  if (biz && industryLabel) {
    return `${biz} is your local ${industryLabel.toLowerCase()}—reach out for hours, services, and custom requests.`;
  }
  if (biz) return `${biz} serves the neighborhood with friendly, reliable service.`;
  return "Welcome — explore our services and ways to get in touch.";
}

function buildSummaryBlurb(userContext = {}, prompt = "") {
  if (isLocalBusinessPrompt(prompt) || cleanString(userContext.goal) === "grow-business") {
    const heroStyle = buildLocalBusinessHeroDescription(prompt, userContext);
    if (heroStyle) return heroStyle;
  }
  const industryLabel = humanizeIndustry(userContext.industry);
  const skills = (userContext.skills || []).filter(Boolean);
  const skillPhrase =
    skills.length > 0
      ? skills.slice(0, 4).join(", ")
      : "";
  const biz = resolvePublicBusinessName(userContext);
  if (biz && skillPhrase) {
    return `${biz} offers ${skillPhrase}.`;
  }
  if (userContext.bio && !isPromptLeakText(userContext.bio)) return userContext.bio;
  if (skillPhrase) return `Professional services highlighting ${skillPhrase}.`;
  if (industryLabel) return `Welcome to our ${industryLabel.toLowerCase()} services.`;
  return "Welcome — explore our services and get in touch.";
}

const BUSINESS_NAME_META_PREFIX_RE =
  /^(?:create\s+a?\s*)?(?:website|web\s*site|site|portfolio|homepage)\s+(?:for\s+)?(?:my\s+|our\s+|the\s+|a\s+local\s+|local\s+)?/i;

const BUSINESS_NAME_INLINE_META_RE =
  /\b(website|web\s*site|portfolio|homepage|create|build|make)\b/gi;

function stripBusinessNameMetaPhrase(text) {
  return cleanString(text)
    .replace(BUSINESS_NAME_META_PREFIX_RE, "")
    .replace(BUSINESS_NAME_INLINE_META_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isUnusableExtractedBusinessName(name) {
  const v = cleanString(name);
  if (!v) return true;
  if (isPlaceholderOwnerName(v)) return true;
  if (v.length > 48) return true;
  if (BUSINESS_NAME_META_PREFIX_RE.test(v) || BUSINESS_NAME_INLINE_META_RE.test(v)) return true;
  if (/\bfor\s+(?:a|my|our|the)\b/i.test(v)) return true;
  if (/\bwebsite\b/i.test(v)) return true;
  const wordCount = v.split(/\s+/).filter(Boolean).length;
  if (wordCount > 6) return true;
  if (v.split(/[.!?]/).filter(Boolean).length > 1) return true;
  return false;
}

function normalizeExtractedBusinessName(candidate) {
  const stripped = stripBusinessNameMetaPhrase(candidate);
  if (isUnusableExtractedBusinessName(stripped)) return "";
  return toTitleCase(stripped);
}

function extractBusinessHintFromPrompt(prompt) {
  const text = cleanString(prompt);
  if (!text) return "";
  const named = text.match(/\b(?:called|named)\s+["«]?([^"».]+?)["»]?(?:\.|,|$)/i);
  if (named?.[1]) {
    const fromNamed = normalizeExtractedBusinessName(named[1]);
    if (fromNamed) return fromNamed;
  }
  const typedEnding = text.match(
    /\b(?:for\s+)?(?:my\s+|our\s+|a\s+local\s+|local\s+)?([A-Za-z][A-Za-z0-9'&\s-]{0,34}\s+(?:bakery|bakeshop|cafe|café|restaurant|salon|studio|grooming(?:\s+studio)?))\b/i
  );
  if (typedEnding?.[1]) {
    const fromType = normalizeExtractedBusinessName(typedEnding[1]);
    if (fromType) return fromType;
  }
  return "";
}

function businessHintForMarketingCopy(prompt, userContext = {}) {
  const biz = resolvePublicBusinessName(userContext) || extractBusinessHintFromPrompt(prompt) || "";
  if (isPlaceholderOwnerName(biz)) return "";
  return biz;
}

function extractBusinessNameFromPrompt(prompt, userContext = {}) {
  const fromUser = cleanString(userContext.businessName);
  if (fromUser) return fromUser;
  return extractBusinessHintFromPrompt(prompt);
}

function parseHoursFromPrompt(prompt) {
  const text = cleanString(prompt);
  if (!text) return null;
  if (!/(hours|open\s+|am|pm|mon|tue|wed|thu|fri|sat|sun)/i.test(text)) return null;
  const rangeMatch = text.match(
    /open\s+([A-Za-z][A-Za-z–\-,\s]+?)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[–-]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i
  );
  if (rangeMatch) {
    const days = rangeMatch[1].trim().replace(/\s+/g, " ");
    const open = rangeMatch[2].trim();
    const close = rangeMatch[3].trim();
    return {
      sectionTitle: "Business hours",
      weekdaysLabel: days,
      weekdays: `${open} – ${close}`,
    };
  }
  const dayTimeRange = text.match(
    /\b((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?(?:\s*[–-]\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?)?)\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[–-]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i
  );
  if (dayTimeRange) {
    return {
      sectionTitle: "Business hours",
      weekdaysLabel: dayTimeRange[1].trim(),
      weekdays: `${dayTimeRange[2].trim()} – ${dayTimeRange[3].trim()}`,
    };
  }
  const simple = text.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*[–-]\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))/i);
  if (simple) {
    return {
      sectionTitle: "Business hours",
      weekdays: `${simple[1]}`,
    };
  }
  return null;
}

function createHoursSectionFromPrompt(prompt) {
  const parsed = parseHoursFromPrompt(prompt);
  if (!parsed) return null;
  return {
    type: "hours",
    visible: true,
    data: parsed,
  };
}

function buildTitleFromPrompt(prompt, fallbackName) {
  const trimmed = cleanString(prompt);
  if (!trimmed) return fallbackName || "AI Portfolio";
  const compact = trimmed.replace(/\s+/g, " ");
  if (compact.length <= 42) return toTitleCase(compact);
  return `${toTitleCase(compact.slice(0, 39))}...`;
}

const GOAL_PORTFOLIO_TITLES = {
  "grow-business": "Business portfolio",
  "find-job": "Professional portfolio",
  "showcase-work": "Creative portfolio",
  "attract-clients": "Freelance portfolio",
};

function fallbackPortfolioTitleFromContext(userContext = {}) {
  const goal = cleanString(userContext.goal);
  if (GOAL_PORTFOLIO_TITLES[goal]) return GOAL_PORTFOLIO_TITLES[goal];
  const industryLabel = humanizeIndustry(userContext.industry);
  if (industryLabel) return `${industryLabel} portfolio`;
  return "Business portfolio";
}

function promptDerivedSiteLabel(prompt = "", userContext = {}) {
  const fromPrompt = extractBusinessNameFromPrompt(prompt, userContext);
  if (fromPrompt) return fromPrompt;
  const industryFromPrompt = inferIndustryLabelFromPrompt(prompt);
  if (industryFromPrompt) return industryFromPrompt;
  return fallbackPortfolioTitleFromContext(userContext);
}

function resolveSiteDisplayName(prompt = "", userContext = {}) {
  const fromProfile = resolvePublicBusinessName(userContext);
  if (fromProfile) return fromProfile;
  return promptDerivedSiteLabel(prompt, userContext);
}

function portfolioTitleFromUserContext(userContext = {}, prompt = "") {
  const business = resolvePublicBusinessName(userContext);
  if (business) return business;
  if (cleanString(prompt)) return promptDerivedSiteLabel(prompt, userContext);
  return fallbackPortfolioTitleFromContext(userContext);
}

function meaningfulContactValue(value) {
  const v = cleanString(value);
  if (!v) return "";
  const lower = v.toLowerCase();
  if (lower === "you@email.com") return "";
  if (/\+1\s*\(555\)\s*000-0000/.test(v)) return "";
  return v;
}

const PROMPT_LEAK_PATTERN =
  /(prompt-shaped|built from the prompt|inspired by:|aligned with the prompt|highlighted by the prompt|representative example aligned)/i;

function isPromptLeakText(text) {
  const v = cleanString(text);
  if (!v) return false;
  if (PROMPT_LEAK_PATTERN.test(v)) return true;
  return Boolean(GOAL_PORTFOLIO_TITLES[v]);
}

function humanizeBadgeText(value) {
  const v = cleanString(value);
  if (!v || isPromptLeakText(v)) return "";
  if (GOAL_PORTFOLIO_TITLES[v]) return "";
  const industryLabel = humanizeIndustry(v);
  if (industryLabel && v.includes("-")) return industryLabel;
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(v)) {
    return v
      .split("-")
      .map((part) => toTitleCase(part))
      .join("-");
  }
  return v;
}

const TEMPLATE_SERVICE_TITLE_RE =
  /(core service|primary offer|highlighted by the prompt|strategy support)/i;

function isTemplateServiceCopy(text) {
  const v = cleanString(text);
  if (!v) return true;
  return TEMPLATE_SERVICE_TITLE_RE.test(v);
}

const PROMPT_OFFERING_HINTS = [
  { re: /\bsourdough\b/i, title: "Sourdough bread" },
  { re: /\bcustom\s+birthday\s+cakes?\b/i, title: "Custom birthday cakes" },
  { re: /\bbirthday\s+cakes?\b/i, title: "Custom birthday cakes" },
  { re: /\bwedding\s+cakes?\b/i, title: "Wedding cakes" },
  { re: /\bcatering\b/i, title: "Event catering" },
  { re: /\bhaircuts?\b/i, title: "Haircuts" },
  { re: /\bstyling\b/i, title: "Styling" },
  { re: /\bcolor(ing)?\b/i, title: "Hair color" },
  { re: /\bgrooming\b/i, title: "Pet grooming" },
  { re: /\bbaths?\b/i, title: "Pet bathing" },
  { re: /\bmanicure|pedicure|nails?\b/i, title: "Nail services" },
  { re: /\bdine[- ]in\b/i, title: "Dine-in" },
  { re: /\btakeout\b/i, title: "Takeout" },
  { re: /\blawn\s+care\b/i, title: "Lawn care" },
  { re: /\blandscap(e|ing)\b/i, title: "Landscaping design" },
  { re: /\bgarden\s+maintenance\b/i, title: "Garden maintenance" },
];

const SERVICE_TITLE_META_RE =
  /\b(website|web\s*site|portfolio|homepage|home\s*page|landing\s*page|online|create|build|make)\b/gi;

function normalizeServiceTitleKey(title) {
  return cleanString(title).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function dedupeServiceTitles(titles = []) {
  const out = [];
  const seen = new Set();
  for (const raw of titles) {
    const title = cleanString(raw);
    if (!title) continue;
    const key = normalizeServiceTitleKey(title);
    if (!key || seen.has(key)) continue;
    if (key.includes("cater") && seen.has("event catering")) continue;
    if (key === "catering" && seen.has("event catering")) continue;
    seen.add(key);
    if (title === "Event catering" || key.includes("cater")) seen.add("event catering");
    out.push(title);
  }
  return out.slice(0, 4);
}

function stripListConnectorPrefix(phrase) {
  return cleanString(phrase).replace(/^(?:and|or|&)\s+/i, "");
}

const TIME_RANGE_FRAGMENT_RE =
  /^\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*[–-]\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?$/i;
const TIME_TOKEN_ONLY_RE = /^\d{1,2}(?::\d{2})?\s*(?:am|pm)$/i;

function isTimeOrScheduleOfferingFragment(phrase) {
  const lower = cleanString(phrase).toLowerCase();
  if (!lower) return true;
  if (TIME_TOKEN_ONLY_RE.test(lower)) return true;
  if (TIME_RANGE_FRAGMENT_RE.test(lower)) return true;
  if (/^(open|closed|hours?)$/i.test(lower)) return true;
  if (
    /^(?:mon|tue|wed|thu|fri|sat|sun)/i.test(lower) &&
    /\d{1,2}\s*(?:am|pm)/i.test(lower)
  ) {
    return true;
  }
  return false;
}

function isLikelyLocationOfferingFragment(phrase) {
  const v = cleanString(phrase);
  if (!v || v.length > 36) return false;
  const words = v.split(/\s+/).filter(Boolean);
  if (words.length > 2) return false;
  if (
    /(bread|cake|cater|salon|hair|color|styling|sourdough|takeout|brunch|dine)/i.test(v)
  ) {
    return false;
  }
  if (words.length === 1 && /^[A-Z][a-z]{2,}$/.test(v)) return true;
  return false;
}

function isValidServiceOfferingPhrase(phrase) {
  const raw = stripListConnectorPrefix(cleanString(phrase).replace(/[.!?]+$/, ""));
  if (!raw) return false;
  if (isTimeOrScheduleOfferingFragment(raw)) return false;
  if (isLikelyLocationOfferingFragment(raw)) return false;
  return Boolean(normalizeListServicePhrase(raw));
}

function stripScheduleAndLocationTailFromPrompt(prompt) {
  let text = cleanString(prompt);
  text = text.replace(
    /,?\s*(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z–\-,\s]*)?\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*[–-]\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)/gi,
    ""
  );
  text = text.replace(
    /,?\s*(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?\s*[–-]\s*(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?(?=\s|,|$)/gi,
    ""
  );
  text = text.replace(/,?\s*[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]+)?\s*$/,"");
  return text.replace(/,\s*$/,"").trim();
}

function isTimeRangeDashDelimiter(text, dashIndex) {
  const before = text.slice(Math.max(0, dashIndex - 24), dashIndex);
  const after = text.slice(dashIndex + 1, dashIndex + 24);
  if (/\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*$/i.test(before) && /^\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?/i.test(after)) {
    return true;
  }
  return false;
}

function normalizeListServicePhrase(phrase) {
  const raw = stripListConnectorPrefix(cleanString(phrase).replace(/[.!?]+$/, ""));
  if (!raw || raw.length > 48) return "";
  const lower = raw.toLowerCase();
  if (isTimeOrScheduleOfferingFragment(raw)) return "";
  if (isLikelyLocationOfferingFragment(raw)) return "";
  if (/^cuts?$/.test(lower)) return "Haircuts";
  if (/^styling$/.test(lower)) return "Styling";
  if (/^color(ing)?$/.test(lower)) return "Hair color";
  if (/^highlights?$/.test(lower)) return "Highlights";
  if (/^blowouts?$/.test(lower)) return "Blowouts";
  if (/^dine[- ]in$/.test(lower)) return "Dine-in";
  if (/^takeout$/.test(lower)) return "Takeout";
  if (/^weekend\s+brunch$/.test(lower)) return "Weekend brunch";
  if (/^sourdough(\s+bread)?$/.test(lower)) return "Sourdough bread";
  if (/custom\s+birthday\s+cakes?/.test(lower)) return "Custom birthday cakes";
  if (/event\s+catering/.test(lower) || /^catering$/.test(lower)) return "Event catering";
  const stripped = raw.replace(SERVICE_TITLE_META_RE, " ").replace(/\s+/g, " ").trim();
  if (!stripped) return "";
  return toTitleCase(stripped);
}

function splitPromptServiceListSegment(segment) {
  return String(segment)
    .split(/\s*,\s*|\s+and\s+/i)
    .map((part) => normalizeListServicePhrase(part))
    .filter(Boolean);
}

function extractCommaSeparatedOfferingsFromPrompt(prompt) {
  const stripped = stripScheduleAndLocationTailFromPrompt(prompt);
  if (!stripped || !/(,|\band\b)/i.test(stripped)) return [];
  if (/^\s*(?:create|build|make)?\s*(?:website|web\s*site|site|portfolio)\b/i.test(cleanString(prompt))) {
    return [];
  }
  if (/\bwith\s+/i.test(stripped)) return [];
  if (/\s[—–]\s/.test(stripped)) return [];
  if (!/(sourdough|bread|cake|cater|bakery|salon|hair|color|styling|groom|lawn|dine|takeout)/i.test(stripped)) {
    return [];
  }
  return stripped
    .split(/\s*,\s*|\s+and\s+/i)
    .map((part) => normalizeListServicePhrase(part))
    .filter(Boolean);
}

function extractListOfferingsFromPrompt(prompt) {
  const text = cleanString(prompt);
  if (!text) return [];

  const segments = [];

  const emDash = text.match(/\s[—–]\s*([^\n]+?)\.?\s*$/);
  if (emDash?.[1] && /,|\band\b/i.test(emDash[1])) {
    const dashPos = text.lastIndexOf(emDash[0]);
    const innerDash = emDash[0].indexOf("–") >= 0 ? emDash[0].indexOf("–") : emDash[0].indexOf("—");
    if (innerDash < 0 || !isTimeRangeDashDelimiter(text, dashPos + innerDash)) {
      segments.push(emDash[1]);
    }
  }
  const spacedHyphen = text.match(/\s-\s+([^\n]+?)\.?\s*$/);
  if (spacedHyphen?.[1] && /,|\band\b/i.test(spacedHyphen[1])) {
    segments.push(spacedHyphen[1]);
  }
  const withList = text.match(/\bwith\s+(.+?)\.?\s*$/i);
  if (withList?.[1] && /,|\band\b/i.test(withList[1])) {
    segments.push(withList[1]);
  }
  const colonList = text.match(/:\s*([^\n]+?)\.?\s*$/);
  if (colonList?.[1] && /,|\band\b/i.test(colonList[1])) {
    segments.push(colonList[1]);
  }

  const out = [];
  for (const segment of segments) {
    for (const item of splitPromptServiceListSegment(segment)) {
      if (!isValidServiceOfferingPhrase(item)) continue;
      if (!out.some((x) => normalizeServiceTitleKey(x) === normalizeServiceTitleKey(item))) {
        out.push(item);
      }
    }
  }
  if (out.length) return out;
  return extractCommaSeparatedOfferingsFromPrompt(prompt);
}

function formatOfferingsListForProse(offerings = []) {
  const deduped = dedupeServiceTitles(offerings);
  if (!deduped.length) return "";
  const lower = deduped.map((item) => item.toLowerCase());
  if (lower.length === 1) return lower[0];
  if (lower.length === 2) return `${lower[0]} and ${lower[1]}`;
  return `${lower.slice(0, -1).join(", ")}, and ${lower[lower.length - 1]}`;
}

function extractServiceOfferingsFromPrompt(prompt) {
  const text = cleanString(prompt);
  if (!text) return [];
  const found = [];
  const add = (title, { preserveExact = false } = {}) => {
    const label = cleanString(title);
    if (!label || isTemplateServiceCopy(label)) return;
    const cleaned = label.replace(SERVICE_TITLE_META_RE, " ").replace(/\s+/g, " ").trim();
    const finalTitle = preserveExact ? cleaned || label : toTitleCase(cleaned || label);
    if (!finalTitle || isTemplateServiceCopy(finalTitle)) return;
    if (!found.some((x) => normalizeServiceTitleKey(x) === normalizeServiceTitleKey(finalTitle))) {
      found.push(finalTitle);
    }
  };

  const listOfferings = extractListOfferingsFromPrompt(prompt);
  if (listOfferings.length) {
    return dedupeServiceTitles(listOfferings);
  }

  for (const hint of PROMPT_OFFERING_HINTS) {
    if (hint.re.test(text)) add(hint.title, { preserveExact: true });
  }

  const quoted = text.match(/"([^"]{2,60})"|'([^']{2,60})'/g) || [];
  for (const segment of quoted) {
    const inner = segment.replace(/^["']|["']$/g, "");
    if (/(cake|bread|catering|salon|lawn|menu|service)/i.test(inner)) add(inner);
  }

  return dedupeServiceTitles(found);
}

function inferIndustryLabelFromPrompt(prompt) {
  const lower = cleanString(prompt).toLowerCase();
  if (/(salon|barber|hair|spa|beauty|nail)/.test(lower)) return "Salon";
  if (/(restaurant|cafe|café|diner|bistro|eatery)/.test(lower)) return "Restaurant";
  if (/(landscap|lawn|garden|yard\s+care)/.test(lower)) return "Landscaping";
  if (/(bakery|bread|pastry|cake|bake)/.test(lower)) return "Bakery";
  if (/(dog\s+groom|pet\s+groom|grooming\s+studio|pet\s+care)/.test(lower)) return "Pet grooming";
  return "";
}

function hashStringForIndex(input = "") {
  let hash = 0;
  const text = String(input);
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash + text.charCodeAt(i) * (i + 1)) % 997;
  }
  return hash;
}

function serviceFeaturesForOffering(title, prompt, index) {
  const titleLower = cleanString(title).toLowerCase();
  const promptLower = cleanString(prompt).toLowerCase();
  if (/sourdough|artisan bread|loaf|bread/.test(titleLower)) {
    return ["Daily bakes", "Whole loaves", "Pre-order welcome"];
  }
  if (/cake|cupcake|pastry|dessert/.test(titleLower)) {
    return ["Custom designs", "Celebration sizes", "Pickup available"];
  }
  if (/cater|tray|platter|event/.test(titleLower)) {
    return ["Event trays", "Advance notice", "Local delivery"];
  }
  if (/^haircuts?$|hair\s*cut|\bcuts?\b/.test(titleLower) && !/color/.test(titleLower)) {
    return ["Walk-ins welcome", "Consultation included", "Fresh finish"];
  }
  if (/hair\s*color|\bcoloring?\b|highlights?/.test(titleLower)) {
    return ["Color matching", "Gloss treatments", "Gentle formulas"];
  }
  if (/^styling$|\bstyling\b|blowout/.test(titleLower)) {
    return ["Event styling", "Blowouts", "Special occasions"];
  }
  if (/(salon|barber)/.test(titleLower) || /(salon|barber)/.test(promptLower)) {
    return ["Walk-ins welcome", "Skilled stylists", "Appointment options"];
  }
  if (/(lawn|mow|landscap|garden)/.test(titleLower)) {
    return ["Seasonal care", "Reliable schedule", "Neighborhood service"];
  }
  if (/(groom|pet|dog|cat)/.test(titleLower)) {
    return ["Gentle handling", "Breed-friendly cuts", "Easy booking"];
  }
  const pools = [
    ["Made to order", "Local pickup", "Ask for details"],
    ["Flexible timing", "Neighborhood service", "Clear pricing"],
    ["Quality ingredients", "Friendly staff", "Custom requests"],
  ];
  const bucket = (hashStringForIndex(title) + index) % pools.length;
  return pools[bucket];
}

function serviceDescriptionForOffering(title, prompt, index, userContext = {}) {
  const titleLower = cleanString(title).toLowerCase();
  const biz = resolvePublicBusinessName(userContext) || extractBusinessHintFromPrompt(prompt);
  if (/sourdough/.test(titleLower)) {
    return "Naturally leavened loaves with a crisp crust and tender crumb, baked fresh throughout the week.";
  }
  if (/birthday|custom cake|celebration cake/.test(titleLower) || (/cake/.test(titleLower) && /custom|birthday/.test(titleLower))) {
    return "Layer cakes with custom flavors, fillings, and finishes for birthdays and milestones.";
  }
  if (/cake/.test(titleLower)) {
    return "Decorated cakes and sweet finishes made to match your theme and guest count.";
  }
  if (/cater/.test(titleLower)) {
    return "Catering menus with trays and platters sized for offices, parties, and community events.";
  }
  if (/bread|pastry|bake/.test(titleLower)) {
    return "From morning pastries to afternoon treats—baked in small batches for consistent freshness.";
  }
  if (/(haircut|cut|trim)/.test(titleLower)) {
    return "Sharp, comfortable cuts tailored to your style and daily routine.";
  }
  if (/(color|highlight|balayage)/.test(titleLower)) {
    return "Color services planned to complement your hair type, tone, and upkeep preferences.";
  }
  if (/(lawn|mow)/.test(titleLower)) {
    return "Reliable mowing, edging, and tidy-ups that keep yards looking sharp week to week.";
  }
  if (/(landscap|garden|plant)/.test(titleLower)) {
    return "Planting, beds, and seasonal refreshes designed for curb appeal and easy upkeep.";
  }
  if (/(groom|pet)/.test(titleLower)) {
    return "Calm, thorough grooming with coat-friendly products and a comfortable visit.";
  }
  const lead = biz ? `${title} from ${biz}` : title;
  const variants = [
    `${lead}—thoughtful service with clear options and friendly help.`,
    `Popular ${titleLower} option${biz ? ` at ${biz}` : ""}, tailored to everyday needs.`,
    `Professional ${titleLower} with attentive service and room for custom requests.`,
  ];
  return variants[index % variants.length];
}

function serviceItemFromOffering(title, prompt, index, userContext = {}) {
  return {
    title,
    description: serviceDescriptionForOffering(title, prompt, index, userContext),
    features: serviceFeaturesForOffering(title, prompt, index),
    price: "",
    duration: "",
    icon: "",
  };
}

function inferLocalBusinessServiceItems(prompt, userContext = {}) {
  const offerings = extractServiceOfferingsFromPrompt(prompt);
  if (offerings.length) {
    return offerings.map((title, index) =>
      serviceItemFromOffering(title, prompt, index, userContext)
    );
  }

  const lower = cleanString(prompt).toLowerCase();
  if (/(bakery|bread|pastry|crumb|cake|bake)/.test(lower)) {
    return [
      {
        title: "Artisan breads & pastries",
        description: "Daily breads, pastries, and seasonal specialties made in-house.",
        features: ["Custom orders", "Pickup", "Gift boxes"],
        price: "",
        duration: "",
        icon: "",
      },
      {
        title: "Catering & celebration cakes",
        description: "Dessert trays and cakes for meetings, parties, and holidays.",
        features: ["Corporate trays", "Parties", "Holiday menus"],
        price: "",
        duration: "",
        icon: "",
      },
    ];
  }
  if (/(salon|barber|hair|spa|beauty)/.test(lower)) {
    return [
      {
        title: "Cuts & styling",
        description: "Everyday cuts, blowouts, and styling tailored to you.",
        features: ["Consultation", "Walk-ins welcome", "Appointments"],
        price: "",
        duration: "",
        icon: "",
      },
      {
        title: "Color & treatments",
        description: "Color, highlights, and treatments to refresh your look.",
        features: ["Color", "Treatments", "Special events"],
        price: "",
        duration: "",
        icon: "",
      },
    ];
  }
  if (/(restaurant|cafe|café|diner|bistro)/.test(lower)) {
    return [
      {
        title: "Dine-in",
        description: "Seasonal menus and favorites served in a welcoming space.",
        features: ["Lunch", "Dinner", "Daily specials"],
        price: "",
        duration: "",
        icon: "",
      },
      {
        title: "Takeout & catering",
        description: "Order ahead for pickup or ask about trays for gatherings.",
        features: ["Takeout", "Catering", "Group orders"],
        price: "",
        duration: "",
        icon: "",
      },
    ];
  }
  if (/(landscap|lawn|garden|yard)/.test(lower)) {
    return [
      {
        title: "Lawn care",
        description: "Mowing, edging, and seasonal lawn maintenance.",
        features: ["Weekly plans", "Seasonal cleanup", "Reliable schedule"],
        price: "",
        duration: "",
        icon: "",
      },
      {
        title: "Landscape design",
        description: "Planting, beds, and outdoor spaces planned to thrive.",
        features: ["Design consults", "Installations", "Maintenance"],
        price: "",
        duration: "",
        icon: "",
      },
    ];
  }
  if (/(dog\s+groom|pet\s+groom|grooming\s+studio|pet\s+care)/.test(lower)) {
    return [
      {
        title: "Full grooming",
        description: "Bath, brush-out, and coat care tailored to your pet.",
        features: ["Breed-friendly", "Gentle handling", "By appointment"],
        price: "",
        duration: "",
        icon: "",
      },
      {
        title: "Add-on services",
        description: "Nail trims, ear cleaning, and extras on request.",
        features: ["Nails", "Puppy visits", "Senior pets"],
        price: "",
        duration: "",
        icon: "",
      },
    ];
  }
  if (/(handyman|repair|plumber|hvac|electric)/.test(lower)) {
    return [
      {
        title: "Residential repairs",
        description: "Reliable fixes for everyday home maintenance needs.",
        features: ["Diagnostics", "Quality parts", "Clear estimates"],
        price: "",
        duration: "",
        icon: "",
      },
      {
        title: "Scheduled service",
        description: "Planned visits for seasonal upkeep and small projects.",
        features: ["Flexible timing", "Follow-up support"],
        price: "",
        duration: "",
        icon: "",
      },
    ];
  }
  const industryLabel = inferIndustryLabelFromPrompt(prompt);
  const bizHint = businessHintForMarketingCopy(prompt, userContext);
  const description = bizHint
    ? `Reliable ${industryLabel ? industryLabel.toLowerCase() : "local"} services from ${bizHint}.`
    : `Reliable ${industryLabel ? industryLabel.toLowerCase() : "local"} services for your neighborhood.`;
  return [
    {
      title: industryLabel ? `${industryLabel} services` : "Everyday services",
      description,
      features: ["Friendly service", "Clear pricing"],
      price: "",
      duration: "",
      icon: "",
    },
    {
      title: "Custom requests",
      description: "Tell us what you need—we will confirm scope and timing.",
      features: ["Consultation", "Flexible scheduling"],
      price: "",
      duration: "",
      icon: "",
    },
  ];
}

function scrubStringField(value) {
  const v = cleanString(value);
  if (!v || isPromptLeakText(v)) return "";
  return v;
}

function scrubHeroData(data = {}, userContext = {}) {
  const localName = cleanString(userContext.name);
  const next = { ...data };
  if (scrubStringField(next.subtitle) === "" && GOAL_PORTFOLIO_TITLES[cleanString(userContext.goal)]) {
    next.subtitle = "";
  }
  next.subtitle = scrubStringField(next.subtitle);
  next.description = scrubStringField(next.description) || cleanString(userContext.bio) || next.description;
  if (isPromptLeakText(next.description)) {
    next.description = "Welcome — explore services and ways to get in touch.";
  }
  next.phoneNumber = meaningfulContactValue(next.phoneNumber || next.phone);
  next.badge1Text = humanizeBadgeText(next.badge1Text);
  next.badge2Text = humanizeBadgeText(next.badge2Text);
  next.badge3Text = humanizeBadgeText(next.badge3Text);
  const businessName = cleanString(userContext.businessName);
  if (businessName) {
    next.title = businessName;
  } else if (
    localName &&
    !isPlaceholderOwnerName(localName) &&
    (isPromptLeakText(next.title) || !cleanString(next.title))
  ) {
    next.title = localName;
  } else if (isPlaceholderOwnerName(next.title)) {
    next.title = "";
  }
  return next;
}

function scrubServicesData(data = {}, _prompt = "") {
  const next = { ...data };
  if (isPromptLeakText(next.sectionIntro)) {
    next.sectionIntro = "";
  }
  const items = Array.isArray(next.items) ? next.items : [];
  next.items = items
    .filter((item) => {
      const title = cleanString(item?.title);
      if (isTemplateServiceCopy(title)) return false;
      return Boolean(title);
    })
    .map((item) => ({
      ...item,
      title: scrubStringField(item?.title) || cleanString(item?.title),
      description: isPromptLeakText(item?.description)
        ? ""
        : scrubStringField(item?.description) || cleanString(item?.description),
    }));
  return next;
}

function scrubAgentSections(sections = [], prompt = "", userContext = {}) {
  return sections.map((section) => {
    if (!isPlainObject(section)) return section;
    const type = cleanString(section.type);
    let data = isPlainObject(section.data) ? { ...section.data } : {};
    if (type === "hero") {
      data = scrubHeroData(data, userContext);
    } else if (type === "services") {
      data = scrubServicesData(data, prompt);
      if (isLocalBusinessPrompt(prompt) && (!Array.isArray(data.items) || data.items.length === 0)) {
        data.items = inferLocalBusinessServiceItems(prompt, userContext);
      }
    } else if (type === "summary") {
      data.email = meaningfulContactValue(data.email);
      data.phone = meaningfulContactValue(data.phone);
      data.location = meaningfulContactValue(data.location);
    } else if (type === "contact") {
      data.email = meaningfulContactValue(data.email);
      data.phone = meaningfulContactValue(data.phone);
      data.location = meaningfulContactValue(data.location);
    }
    return { ...section, data };
  });
}

function pickPublicSiteTitle(value) {
  const v = cleanString(value);
  if (!v || isPlaceholderOwnerName(v)) return "";
  if (isUnusableExtractedBusinessName(v)) return "";
  return v;
}

function resolveDraftPublicTitle(sections = [], fallbackTitle = "", prompt = "", userContext = {}) {
  const summary = sections.find((s) => cleanString(s.type) === "summary");
  const hero = sections.find((s) => cleanString(s.type) === "hero");
  return (
    pickPublicSiteTitle(summary?.data?.name) ||
    pickPublicSiteTitle(hero?.data?.title) ||
    pickPublicSiteTitle(fallbackTitle) ||
    resolveSiteDisplayName(prompt, userContext)
  );
}

const LOCAL_BUSINESS_DENIED_SECTION_TYPES = new Set([
  "projects",
  "videoEmbed",
  "dashboardChart",
  "dashboardTable",
  "caseStudy",
]);

function filterSectionsForLocalBusiness(sections = [], prompt = "") {
  if (!isLocalBusinessPrompt(prompt)) return sections;
  return sections.filter(
    (section) => !LOCAL_BUSINESS_DENIED_SECTION_TYPES.has(cleanString(section?.type))
  );
}

function applyBusinessBrandingToSections(sections = [], prompt = "", userContext = {}) {
  const siteName = resolveSiteDisplayName(prompt, userContext);
  const tagline = buildSummaryTagline(userContext, prompt);
  return sections.map((section) => {
    if (!isPlainObject(section)) return section;
    const type = cleanString(section.type);
    const data = isPlainObject(section.data) ? { ...section.data } : {};
    if (type === "summary" && siteName) {
      data.name = siteName;
      if (tagline) data.title = tagline;
      if (!cleanString(data.bio) || isPromptLeakText(data.bio)) {
        data.bio = buildSummaryBlurb(userContext, prompt);
      }
      if (!cleanString(data.summary) || /portfolio highlighting/i.test(String(data.summary))) {
        data.summary = buildSummaryBlurb(userContext, prompt);
      }
    }
    if (type === "hero" && siteName) {
      data.title = siteName;
      if (tagline) {
        data.subtitle = tagline;
        data.tagline = tagline;
      }
      if (!cleanString(data.description) || isPromptLeakText(data.description)) {
        data.description = buildLocalBusinessHeroDescription(prompt, userContext);
      }
      data.badge2Text = humanizeIndustry(userContext.industry);
    }
    if (type === "services" && isLocalBusinessPrompt(prompt)) {
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length || items.every((item) => isTemplateServiceCopy(item?.title))) {
        data.items = inferLocalBusinessServiceItems(prompt, userContext);
      }
    }
    return { ...section, data };
  });
}

function finalizeAgentDraft(draft, prompt = "", userContext = {}) {
  let sections = scrubAgentSections(draft.sections || [], prompt, userContext);
  sections = filterSectionsForLocalBusiness(sections, prompt);
  sections = applyBusinessBrandingToSections(sections, prompt, userContext);
  const siteName = resolveDraftPublicTitle(sections, draft.title, prompt, userContext);
  return {
    ...draft,
    title: siteName,
    businessName: cleanString(userContext.businessName) || "",
    sections,
  };
}

function isLocalBusinessPrompt(prompt) {
  const lower = cleanString(prompt).toLowerCase();
  return /(local business|handyman|cleaning|plumber|salon|barber|cafe|café|restaurant|bistro|diner|eatery|bakery|landscap|hvac|roofing|contractor|home service|repair service|auto detail|pet groom|dog groom|grooming studio|pet care|dine[- ]in|takeout|brunch|sourdough|birthday cake|custom cake|event catering|catering for)/.test(
    lower
  );
}

function normalizeThemeId(themeId) {
  const cleaned = cleanString(themeId).toLowerCase();
  return ALLOWED_THEMES.includes(cleaned) ? cleaned : DEFAULT_THEME;
}

function inferThemeId(prompt) {
  const lower = cleanString(prompt).toLowerCase();
  if (/(minimal|editorial|paper|clean|light|airy)/.test(lower)) {
    return "paper";
  }
  if (/(warm|sunset|sunrise|hospitality|food|creative|bold)/.test(lower)) {
    return "sunrise";
  }
  if (/(forest|nature|organic|eco|sustainable|garden|woodland)/.test(lower)) {
    return "forest";
  }
  if (/(ocean|marine|coastal|nautical|aqua|seaside|underwater|beach)/.test(lower)) {
    return "ocean";
  }
  if (/(midnight|cosmic|galaxy|vaporwave|neon|purple|noir)/.test(lower)) {
    return "midnight";
  }
  if (/(clay|terracotta|earth|rustic|earthy|pottery)/.test(lower)) {
    return "clay";
  }
  if (/(slate|corporate|enterprise|formal|finance|banking|executive)/.test(lower)) {
    return "slate";
  }
  if (/(rose|blush|feminine|spa|wedding|bouquet)/.test(lower)) {
    return "rose";
  }
  return DEFAULT_THEME;
}

function buildSocialLinks(user = {}) {
  const socialLinks = {
    github: cleanString(user.github),
    linkedin: cleanString(user.linkedin),
    twitter: cleanString(user.twitter),
    instagram: cleanString(user.instagram),
    website: cleanString(user.website),
  };

  return Object.fromEntries(Object.entries(socialLinks).filter(([, value]) => value));
}

function findUnsupportedNeed(prompt) {
  const lower = cleanString(prompt).toLowerCase();
  if (!lower) return "";

  for (const hint of UNSUPPORTED_HINTS) {
    const hits = hint.tokens.reduce((count, token) => {
      return count + (lower.includes(token) ? 1 : 0);
    }, 0);
    if (hits >= hint.threshold) {
      return hint.label;
    }
  }

  return "";
}

function buildUnsupportedCapabilityError(requestedCapability, unsupportedNeed) {
  return new PortfolioValidationError(`Unsupported capability requested: ${unsupportedNeed}`, {
    code: "UNSUPPORTED_BLOCK_NEED",
    details: {
      blockType: unsupportedNeed,
      template: "agent",
      requestedCapability,
      closestKnownBlocks: getClosestKnownBlocks("agent", requestedCapability),
    },
  });
}

function buildBlockCatalogPrompt() {
  return getBlockTypesForTemplate("agent").map((block) => ({
    type: block.type,
    label: block.label,
    description: block.description,
    dataShape: BLOCK_DATA_HINTS[block.type]?.dataShape || {},
  }));
}

function buildUserContext(user = {}, payload = {}) {
  const businessName = resolveOwnerBusinessName(user, payload);
  return {
    name: buildDisplayName(user),
    businessName,
    tagline: cleanString(user.tagline) || cleanString(payload.tagline),
    email: cleanString(user.email),
    phone: cleanString(user.phone),
    location: cleanString(user.location),
    bio: cleanString(user.bio),
    goal: cleanString(user.goal),
    industry: cleanString(user.industry),
    experienceLevel: cleanString(user.experienceLevel),
    skills: Array.isArray(user.skills) ? user.skills.filter(Boolean).slice(0, 12) : [],
    socialLinks: buildSocialLinks(user),
  };
}

function createSummarySection(prompt, userContext) {
  const email = meaningfulContactValue(userContext.email);
  const phone = meaningfulContactValue(userContext.phone);
  const siteName = resolveSiteDisplayName(prompt, userContext);
  const tagline = buildSummaryTagline(userContext, prompt);
  return {
    type: "summary",
    data: {
      name: siteName,
      title: tagline || humanizeIndustry(userContext.industry) || "Welcome",
      bio: buildSummaryBlurb(userContext, prompt),
      summary: buildSummaryBlurb(userContext, prompt),
      email,
      phone,
      location: meaningfulContactValue(userContext.location),
      profileImage: "",
      resumeUrl: "",
    },
  };
}

function createHeroSection(prompt, userContext) {
  const localBusiness = isLocalBusinessPrompt(prompt) || cleanString(userContext.goal) === "grow-business";
  const siteName = resolveSiteDisplayName(prompt, userContext);
  const tagline = buildSummaryTagline(userContext, prompt);
  const industryLabel = humanizeIndustry(userContext.industry);
  const skillBadge = cleanString(userContext.skills[0]);
  return {
    type: "hero",
    data: {
      title: siteName,
      subtitle: tagline,
      tagline,
      description: buildSummaryBlurb(userContext, prompt),
      ctaText: "Get in touch",
      secondaryButtonText: localBusiness ? "View services" : "Explore work",
      phoneNumber: meaningfulContactValue(userContext.phone),
      imageUrl: "",
      badge1Text: humanizeBadgeText(skillBadge) || humanizeBadgeText(userContext.experienceLevel),
      badge2Text: industryLabel,
      badge3Text: humanizeBadgeText(userContext.skills[1]) || humanizeBadgeText(userContext.skills[2]),
    },
  };
}

function createProjectsSection(prompt) {
  return {
    type: "projects",
    data: {
      items: [
        {
          name: "Featured project",
          description:
            "A featured example you can replace with a real client project, outcomes, and links.",
          about: "Use the editor to replace this with your real work, links, and outcomes.",
          time: "Recent work",
          githubUrl: "",
          liveUrl: "",
          link: "",
        },
      ],
    },
  };
}

function createServicesSection(prompt, userContext = {}) {
  const localBusiness =
    isLocalBusinessPrompt(prompt) || cleanString(userContext.goal) === "grow-business";
  if (localBusiness) {
    return {
      type: "services",
      data: {
        sectionTitle: "Services",
        sectionIntro: "",
        items: inferLocalBusinessServiceItems(prompt, userContext),
      },
    };
  }
  return {
    type: "services",
    data: {
      sectionTitle: "What I Offer",
      sectionIntro: "",
      items: [
        {
          title: "Consulting",
          description: "Hands-on support scoped to your goals and timeline.",
          features: ["Discovery", "Delivery", "Clear outcomes"],
          price: "",
          duration: "",
          icon: "",
        },
        {
          title: "Advisory",
          description: "Planning and recommendations to move work forward.",
          features: ["Recommendations", "Roadmap", "Next steps"],
          price: "",
          duration: "",
          icon: "",
        },
      ],
    },
  };
}

function createFaqSection() {
  return {
    type: "faq",
    data: {
      sectionTitle: "Frequently asked questions",
      sectionIntro: "Helpful answers that remove friction before the first conversation.",
      items: [
        {
          question: "What kinds of engagements are the best fit?",
          answer: "Add a concise answer that sets expectations and clarifies scope.",
        },
      ],
    },
  };
}

function createClientLogosSection() {
  return {
    type: "clientLogos",
    data: {
      sectionTitle: "Trusted by",
      sectionIntro: "Add clients, partners, or brands that strengthen credibility.",
      items: [
        {
          name: "Client name",
          logoUrl: "",
          url: "",
        },
      ],
    },
  };
}

function createCertificationsSection() {
  return {
    type: "certifications",
    data: {
      sectionTitle: "Certifications",
      items: [
        {
          name: "Certification name",
          issuer: "Issuing organization",
          credentialId: "",
          earnedDate: "",
          expiresDate: "",
          url: "",
        },
      ],
    },
  };
}

function createLanguagesSection() {
  return {
    type: "languages",
    data: {
      sectionTitle: "Languages",
      items: [
        {
          name: "English",
          proficiency: "Fluent",
        },
      ],
    },
  };
}

function createTeamSection() {
  return {
    type: "team",
    data: {
      sectionTitle: "Team",
      sectionIntro: "Introduce the people behind the delivery.",
      items: [
        {
          name: "Team member",
          role: "Role",
          bio: "Add a short bio describing this person's contribution.",
          imageUrl: "",
          profileUrl: "",
        },
      ],
    },
  };
}

function createVideoEmbedSection() {
  return {
    type: "videoEmbed",
    data: {
      sectionTitle: "Featured video",
      title: "Reel or walkthrough",
      description: "Add a featured video that helps visitors understand the work quickly.",
      provider: "",
      embedUrl: "",
      videoUrl: "",
      posterImageUrl: "",
    },
  };
}

function createCaseStudySection() {
  return {
    type: "caseStudy",
    data: {
      title: "Representative engagement",
      client: "",
      industry: "",
      challenge: "Summarize the starting challenge or opportunity.",
      solution: "Explain the approach, deliverable, or system that was created.",
      outcome: "Describe the result, business value, or user impact.",
      metrics: ["Add measurable impact"],
      tools: [],
      link: "",
    },
  };
}

function createContactSection(userContext) {
  return {
    type: "contact",
    data: {
      title: "Let's connect",
      subtitle: "Start a conversation about this portfolio direction.",
      email: meaningfulContactValue(userContext.email),
      phone: meaningfulContactValue(userContext.phone),
      location: meaningfulContactValue(userContext.location),
      website: userContext.socialLinks.website || "",
      hours: "",
      note: "",
    },
  };
}

function createSkillsSection(userContext) {
  return {
    type: "skills",
    data: {
      items: userContext.skills.length
        ? userContext.skills.slice(0, 8).map((skill) => ({
            name: skill,
            level: "Strong",
            category: userContext.industry || "Core capability",
          }))
        : [
            { name: "Strategy", level: "Strong", category: "Core capability" },
            { name: "Communication", level: "Strong", category: "Core capability" },
            { name: "Execution", level: "Strong", category: "Core capability" },
          ],
    },
  };
}

function createChartSection() {
  return {
    type: "dashboardChart",
    data: {
      chartTitle: "Portfolio metrics snapshot",
      xAxisLabel: "Quarter",
      yAxisLabel: "Impact",
      data: {
        sales: [18, 26, 31, 40],
        revenue: [22, 30, 38, 45],
        xLabels: ["Q1", "Q2", "Q3", "Q4"],
        hiddenPoints: [],
      },
      categories: ["Insights", "Delivery", "Communication"],
      categoryData: [38, 34, 28],
      isActive: true,
    },
  };
}

function createTableSection() {
  return {
    type: "dashboardTable",
    data: {
      tableTitle: "Capability summary",
      tableData: [
        { name: "Analysis", value: 92, percentage: 40, icon: "AN", link: "", buttonText: "" },
        { name: "Modeling", value: 88, percentage: 35, icon: "ML", link: "", buttonText: "" },
        { name: "Storytelling", value: 84, percentage: 25, icon: "ST", link: "", buttonText: "" },
      ],
    },
  };
}

function buildFallbackDraft(prompt, userContext, payload = {}) {
  const lower = cleanString(prompt).toLowerCase();
  const localBusiness = isLocalBusinessPrompt(prompt);
  const looksLikeService =
    localBusiness ||
    /(agency|studio|service|consult|freelance|repair|home|clinic|brand|business)/.test(lower);
  const looksLikeData =
    /(data|dashboard|analytics|machine learning|ml|ai|insight|experiment|model)/.test(lower);
  const looksLikeNarrative =
    /(product|case study|strategy|consultant|designer|growth|ux)/.test(lower);
  const wantsFaq =
    /(faq|frequently asked|common questions|objections|pricing questions)/.test(lower);
  const wantsClientProof =
    /(trusted by|logos|logo cloud|logo strip|brands worked with|clients worked with|partners)/.test(lower);
  const wantsCredentials =
    /(certif|credential|licensed|license|accredit|board[- ]certified|pmp|scrum|aws certification)/.test(lower);
  const wantsLanguages =
    /(language|languages|bilingual|multilingual|english|spanish|french|german|arabic|portuguese)/.test(lower);
  const wantsTeam =
    /(agency|studio|collective|team|crew)/.test(lower);
  const wantsVideo =
    /(video|reel|showreel|demo|walkthrough|youtube|vimeo|loom|talk)/.test(lower);

  const sections = [];
  if (looksLikeService) sections.push(createHeroSection(prompt, userContext));
  sections.push(createSummarySection(prompt, userContext));

  if (looksLikeService) sections.push(createServicesSection(prompt, userContext));
  const hoursSection = createHoursSectionFromPrompt(prompt);
  if (hoursSection) sections.push(hoursSection);
  if (wantsFaq) sections.push(createFaqSection());
  if (wantsClientProof) sections.push(createClientLogosSection());
  if (wantsTeam) sections.push(createTeamSection());
  if (looksLikeData && !localBusiness) {
    sections.push(createChartSection());
    sections.push(createTableSection());
  }
  if (looksLikeNarrative && !localBusiness) sections.push(createCaseStudySection());
  if (wantsCredentials) sections.push(createCertificationsSection());
  if (wantsLanguages) sections.push(createLanguagesSection());
  if (wantsVideo && !localBusiness) sections.push(createVideoEmbedSection());

  if (!localBusiness) sections.push(createProjectsSection(prompt));
  if (!looksLikeService && userContext.skills.length) sections.push(createSkillsSection(userContext));
  sections.push(createContactSection(userContext));

  return finalizeAgentDraft(
    {
      title:
        cleanString(payload.title) || resolveSiteDisplayName(prompt, userContext),
      themeId: inferThemeId(prompt),
      layoutMode: "stacked",
      socialLinks: userContext.socialLinks,
      sections: sections.slice(0, 10),
    },
    prompt,
    userContext
  );
}

function normalizeGeneratedDraft(draft, prompt, userContext, payload = {}) {
  if (!isPlainObject(draft)) {
    return buildFallbackDraft(prompt, userContext, payload);
  }

  const sections = Array.isArray(draft.sections)
    ? draft.sections
        .filter((section) => isPlainObject(section) && cleanString(section.type))
        .map((section) => ({
          type: cleanString(section.type),
          visible: section.visible === undefined ? true : Boolean(section.visible),
          data: isPlainObject(section.data) ? section.data : {},
        }))
    : [];

  return finalizeAgentDraft(
    {
      title:
        cleanString(draft.title) ||
        cleanString(payload.title) ||
        resolveSiteDisplayName(prompt, userContext),
      themeId: normalizeThemeId(draft.themeId || inferThemeId(prompt)),
      layoutMode: draft.layoutMode === "singleSection" ? "singleSection" : "stacked",
      themeTokens: isPlainObject(draft.themeTokens) ? draft.themeTokens : {},
      socialLinks: isPlainObject(draft.socialLinks)
        ? draft.socialLinks
        : userContext.socialLinks,
      unsupportedNeed: cleanString(draft.unsupportedNeed),
      sections: sections.length ? sections : buildFallbackDraft(prompt, userContext, payload).sections,
    },
    prompt,
    userContext
  );
}

function normalizeEditableSections(sections, fallbackSections = []) {
  const nextSections = Array.isArray(sections)
    ? sections
        .filter((section) => isPlainObject(section) && cleanString(section.type))
        .map((section) => ({
          type: cleanString(section.type),
          visible: section.visible === undefined ? true : Boolean(section.visible),
          data: isPlainObject(section.data) ? section.data : {},
        }))
    : [];

  return nextSections.length ? nextSections : fallbackSections;
}

function normalizeEditablePortfolio(currentPortfolio, currentDraft) {
  const base = isPlainObject(currentDraft) ? currentDraft : currentPortfolio;
  const fallbackSections = Array.isArray(currentPortfolio?.sections)
    ? currentPortfolio.sections.map((section) => ({
        type: cleanString(section.type),
        visible: section.visible !== false,
        data: isPlainObject(section.data) ? section.data : {},
      }))
    : [];

  return {
    title: cleanString(base?.title) || cleanString(currentPortfolio?.title) || "Portfolio",
    themeId: normalizeThemeId(base?.themeId || currentPortfolio?.themeId || DEFAULT_THEME),
    layoutMode:
      cleanString(base?.layoutMode) === "singleSection" ||
      cleanString(currentPortfolio?.layoutMode) === "singleSection"
        ? "singleSection"
        : "stacked",
    themeTokens: isPlainObject(base?.themeTokens)
      ? base.themeTokens
      : isPlainObject(currentPortfolio?.themeTokens)
        ? currentPortfolio.themeTokens
        : {},
    socialLinks: isPlainObject(base?.socialLinks)
      ? base.socialLinks
      : isPlainObject(currentPortfolio?.socialLinks)
        ? currentPortfolio.socialLinks
        : {},
    sections: normalizeEditableSections(base?.sections, fallbackSections),
  };
}

function createGallerySection() {
  return {
    type: "gallery",
    data: {
      items: [
        {
          title: "Featured visual",
          image: "",
          description: "Add a visual example that supports the story you want to tell.",
        },
      ],
    },
  };
}

function buildEditFallbackDraft(instruction, currentPortfolio) {
  const lower = cleanString(instruction).toLowerCase();
  const next = JSON.parse(JSON.stringify(currentPortfolio));
  const insertBeforeContact = (section) => {
    if (next.sections.some((item) => item.type === section.type)) return;
    const contactIndex = next.sections.findIndex((item) => item.type === "contact");
    const insertIndex = contactIndex >= 0 ? contactIndex : next.sections.length;
    next.sections.splice(insertIndex, 0, section);
  };

  if (/(single[ -]?section|one[ -]?page|one section|single page)/.test(lower)) {
    next.layoutMode = "singleSection";
  }

  if (/(stacked|scrolling|full page)/.test(lower)) {
    next.layoutMode = "stacked";
  }

  if (/(minimal|clean|editorial|lighter)/.test(lower)) {
    next.themeId = "paper";
  }

  if (/(bold|bolder|vibrant|warmer|creative)/.test(lower)) {
    next.themeId = "sunrise";
  }

  if (/(professional|sleek|polished)/.test(lower)) {
    next.themeId = "aurora";
  }

  if (/(forest|nature|organic|eco|sustainable)/.test(lower)) {
    next.themeId = "forest";
  }
  if (/(ocean|marine|coastal|nautical|aqua)/.test(lower)) {
    next.themeId = "ocean";
  }
  if (/(midnight|cosmic|galaxy|vaporwave)/.test(lower)) {
    next.themeId = "midnight";
  }
  if (/(terracotta|rustic|earthy|clay)/.test(lower)) {
    next.themeId = "clay";
  }
  if (/(corporate|enterprise|formal|slate)/.test(lower)) {
    next.themeId = "slate";
  }
  if (/(blush|feminine|spa|wedding|rose)\b/.test(lower)) {
    next.themeId = "rose";
  }

  if (/(more visual|show visuals|image-heavy|add gallery)/.test(lower)) {
    const hasGallery = next.sections.some((section) => section.type === "gallery");
    if (!hasGallery) {
      const insertIndex = Math.max(0, next.sections.length - 1);
      next.sections.splice(insertIndex, 0, createGallerySection());
    }
  }

  if (/(more minimal|simpler|streamline|trim)/.test(lower)) {
    next.sections = next.sections.filter(
      (section) => !["blog", "gallery", "dashboardTable"].includes(section.type)
    );
  }

  if (/(more professional|executive)/.test(lower)) {
    next.sections = next.sections.filter((section) => section.type !== "gallery");
    const summary = next.sections.find((section) => section.type === "summary");
    if (summary && isPlainObject(summary.data)) {
      summary.data.summary =
        cleanString(summary.data.summary) ||
        "A polished portfolio focused on credibility, clarity, and measurable outcomes.";
    }
  }

  if (/(faq|common questions|objections)/.test(lower)) {
    insertBeforeContact(createFaqSection());
  }

  if (/(trusted by|logos|logo strip|partners|brands worked with)/.test(lower)) {
    insertBeforeContact(createClientLogosSection());
  }

  if (/(certif|credential|licensed|license|accredit)/.test(lower)) {
    insertBeforeContact(createCertificationsSection());
  }

  if (/(language|languages|bilingual|multilingual)/.test(lower)) {
    insertBeforeContact(createLanguagesSection());
  }

  if (/(team|agency|studio|collective|crew)/.test(lower)) {
    insertBeforeContact(createTeamSection());
  }

  if (/(video|reel|showreel|demo|walkthrough|youtube|vimeo|loom|talk)/.test(lower)) {
    insertBeforeContact(createVideoEmbedSection());
  }

  return next;
}

function normalizeEditDraft(draft, currentPortfolio, instruction) {
  if (!isPlainObject(draft)) {
    return buildEditFallbackDraft(instruction, currentPortfolio);
  }

  return {
    title: cleanString(draft.title) || currentPortfolio.title,
    themeId: normalizeThemeId(draft.themeId || currentPortfolio.themeId),
    layoutMode: cleanString(draft.layoutMode) === "singleSection" ? "singleSection" : "stacked",
    themeTokens: isPlainObject(draft.themeTokens) ? draft.themeTokens : currentPortfolio.themeTokens,
    socialLinks: isPlainObject(draft.socialLinks) ? draft.socialLinks : currentPortfolio.socialLinks,
    sections: normalizeEditableSections(draft.sections, currentPortfolio.sections),
  };
}

function buildEditChangeSummary(currentPortfolio, nextPortfolio) {
  const beforeTypes = currentPortfolio.sections.map((section) => section.type);
  const afterTypes = nextPortfolio.sections.map((section) => section.type);
  const addedSections = afterTypes.filter((type) => !beforeTypes.includes(type));
  const removedSections = beforeTypes.filter((type) => !afterTypes.includes(type));
  const changedSections = nextPortfolio.sections
    .filter((section, index) => {
      const before = currentPortfolio.sections[index];
      if (!before || before.type !== section.type) return false;
      return JSON.stringify(before.data || {}) !== JSON.stringify(section.data || {});
    })
    .map((section) => section.type);

  const summary = [];

  if (currentPortfolio.themeId !== nextPortfolio.themeId) {
    summary.push(`Theme changes from ${currentPortfolio.themeId} to ${nextPortfolio.themeId}.`);
  }

  if (currentPortfolio.layoutMode !== nextPortfolio.layoutMode) {
    summary.push(
      `Layout changes from ${currentPortfolio.layoutMode} to ${nextPortfolio.layoutMode}.`
    );
  }

  if (currentPortfolio.title !== nextPortfolio.title) {
    summary.push("Portfolio title is updated.");
  }

  if (addedSections.length) {
    summary.push(`Adds ${addedSections.join(", ")} section${addedSections.length === 1 ? "" : "s"}.`);
  }

  if (removedSections.length) {
    summary.push(
      `Removes ${removedSections.join(", ")} section${removedSections.length === 1 ? "" : "s"}.`
    );
  }

  if (changedSections.length) {
    summary.push(
      `Rewrites content in ${changedSections.join(", ")} section${changedSections.length === 1 ? "" : "s"}.`
    );
  }

  if (!summary.length) {
    summary.push("Keeps the current structure and makes only light refinements.");
  }

  return {
    addedSections,
    removedSections,
    changedSections,
    summary,
  };
}

async function generateEditDraftWithOpenAI(instruction, userContext, currentPortfolio) {
  const client = getOpenAIClient();
  if (!client) {
    return {
      source: "fallback",
      draft: buildEditFallbackDraft(instruction, currentPortfolio),
    };
  }

  const blockCatalog = buildBlockCatalogPrompt();
  const response = await client.chat.completions.create({
    model: OPENAI_MODEL,
    temperature: 0.35,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You are editing an existing block-based portfolio. Output valid JSON only. Preserve the same overall identity unless the instruction explicitly asks for a stronger change. Use only allowed themes and block types. Return a full proposed portfolio state rather than prose.",
      },
      {
        role: "user",
        content: JSON.stringify(
          {
            task: "Edit this existing agent portfolio according to the instruction.",
            instruction,
            allowedThemes: ALLOWED_THEMES,
            userContext,
            blockCatalog,
            currentPortfolio,
            outputSchema: {
              title: "string",
              themeId: `one of: ${ALLOWED_THEMES.join(", ")}`,
              layoutMode: "stacked | singleSection",
              themeTokens: {
                accent: "",
                accentStrong: "",
                page: "",
                text: "",
              },
              socialLinks: {
                github: "",
                linkedin: "",
                twitter: "",
                instagram: "",
                website: "",
              },
              sections: [
                {
                  type: "one allowed block type",
                  visible: true,
                  data: "object that matches the selected block shape",
                },
              ],
            },
          },
          null,
          2
        ),
      },
    ],
  });

  const content = response.choices?.[0]?.message?.content || "{}";
  return {
    source: "openai",
    draft: normalizeEditDraft(JSON.parse(content), currentPortfolio, instruction),
  };
}

async function proposeAgentPortfolioEdit(user = {}, savedPortfolio = {}, payload = {}) {
  const instruction = cleanString(payload.instruction);
  if (!instruction) {
    throw new PortfolioValidationError("instruction is required", {
      code: "INSTRUCTION_REQUIRED",
    });
  }

  const heuristicUnsupportedNeed = findUnsupportedNeed(instruction);
  if (heuristicUnsupportedNeed) {
    throw buildUnsupportedCapabilityError(instruction, heuristicUnsupportedNeed);
  }

  const currentPortfolio = normalizeEditablePortfolio(savedPortfolio, payload.currentDraft);
  const userContext = buildUserContext(user, payload);

  let generated;
  try {
    generated = await generateEditDraftWithOpenAI(instruction, userContext, currentPortfolio);
  } catch (err) {
    console.error("agentPortfolioGenerator.generateEditDraftWithOpenAI error:", err);
    generated = {
      source: "fallback",
      draft: buildEditFallbackDraft(instruction, currentPortfolio),
    };
  }

  const proposal = normalizeEditDraft(generated.draft, currentPortfolio, instruction);

  return {
    source: generated.source,
    proposal,
    changes: buildEditChangeSummary(currentPortfolio, proposal),
  };
}

async function generateDraftWithOpenAI(prompt, userContext, payload = {}) {
  const client = getOpenAIClient();
  if (!client) {
    return {
      source: "fallback",
      draft: buildFallbackDraft(prompt, userContext, payload),
    };
  }

  const blockCatalog = buildBlockCatalogPrompt();
  const response = await client.chat.completions.create({
    model: OPENAI_MODEL,
    temperature: 0.4,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You generate portfolio compositions using ONLY the provided block catalog. Output valid JSON only. Choose 3 to 7 sections. Keep all text concise and immediately renderable. Do not invent unsupported blocks, app features, or data structures. If the request mainly requires unsupported interactive product features, set unsupportedNeed to a short phrase and return an empty sections array.",
      },
      {
        role: "user",
        content: JSON.stringify(
          {
            task: "Create a unified agent portfolio draft from this user prompt.",
            prompt,
            instructions: [
              "Honor specific facts in the user prompt (business name, hours, services, location) in section data.",
              "Never paste the raw prompt or meta-instructions as visible copy.",
              "Use an Hours section when hours or opening times are mentioned.",
              "Use the owner's businessName from userContext when goal is grow-business.",
            ],
            preferredTemplate: "agent",
            allowedThemes: ALLOWED_THEMES,
            userContext,
            blockCatalog,
            outputSchema: {
              title: "string",
              themeId: `one of: ${ALLOWED_THEMES.join(", ")}`,
              layoutMode: "stacked | singleSection",
              unsupportedNeed: "string or empty",
              socialLinks: {
                github: "",
                linkedin: "",
                twitter: "",
                instagram: "",
                website: "",
              },
              sections: [
                {
                  type: "one allowed block type",
                  visible: true,
                  data: "object that matches the selected block shape",
                },
              ],
            },
          },
          null,
          2
        ),
      },
    ],
  });

  const content = response.choices?.[0]?.message?.content || "{}";
  return {
    source: "openai",
    draft: normalizeGeneratedDraft(JSON.parse(content), prompt, userContext, payload),
  };
}

async function generateAgentPortfolioFromPrompt(ownerId, user = {}, payload = {}) {
  const prompt = cleanString(payload.prompt);
  if (!prompt) {
    throw new PortfolioValidationError("prompt is required", {
      code: "PROMPT_REQUIRED",
    });
  }

  const heuristicUnsupportedNeed = findUnsupportedNeed(prompt);
  if (heuristicUnsupportedNeed) {
    throw buildUnsupportedCapabilityError(prompt, heuristicUnsupportedNeed);
  }

  const userContext = buildUserContext(user, payload);
  let generated;

  try {
    generated = await generateDraftWithOpenAI(prompt, userContext, payload);
  } catch (err) {
    console.error("agentPortfolioGenerator.generateDraftWithOpenAI error:", err);
    generated = {
      source: "fallback",
      draft: buildFallbackDraft(prompt, userContext, payload),
    };
  }

  const draft = normalizeGeneratedDraft(generated.draft, prompt, userContext, payload);
  if (draft.unsupportedNeed) {
    throw buildUnsupportedCapabilityError(prompt, draft.unsupportedNeed);
  }

  const portfolio = await createAgentPortfolio(ownerId, {
    baseTemplate: cleanString(payload.baseTemplate) || "agent",
    title: draft.title,
    businessName: draft.businessName || userContext.businessName || "",
    visibility: cleanString(payload.visibility) || "private",
    hideBranding: Boolean(payload.hideBranding),
    socialLinks: draft.socialLinks,
    themeId: draft.themeId,
    themeTokens: draft.themeTokens,
    layoutMode: draft.layoutMode,
    requestedCapability: prompt,
    generationModel: generated.source === "openai" ? OPENAI_MODEL : "fallback-composer",
    generationVersion: GENERATION_VERSION,
    generationPromptHash: hashPrompt(prompt),
    sections: draft.sections,
  });

  return {
    portfolio,
    source: generated.source,
  };
}

module.exports = {
  ALLOWED_THEMES,
  GENERATION_VERSION,
  OPENAI_MODEL,
  generateAgentPortfolioFromPrompt,
  proposeAgentPortfolioEdit,
  buildFallbackDraft,
  buildUserContext,
  normalizeGeneratedDraft,
};
