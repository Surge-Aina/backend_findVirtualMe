const SERVICE_TITLE_META_RE =
  /\b(website|web\s*site|portfolio|homepage|home\s*page|landing\s*page|online|create|build|make)\b/gi;

const DAY_NAME =
  "(?:mon|tue|wed|thu|fri|sat|sun)(?:day)?";
const DAY_RANGE =
  `${DAY_NAME}(?:\\s*[–\\-]\\s*${DAY_NAME})?`;
const TIME_TOKEN = "\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)";
const TIME_RANGE = `${TIME_TOKEN}\\s*[–\\-]\\s*${TIME_TOKEN}`;

const OFFERING_PHRASE_ALIASES = [
  [/^cuts?$/, "Haircuts"],
  [/^haircuts?$/, "Haircuts"],
  [/^styling$/, "Styling"],
  [/^color(ing)?$/, "Hair color"],
  [/^highlights?$/, "Highlights"],
  [/^blowouts?$/, "Blowouts"],
  [/^nails?$/, "Nail services"],
  [/^dine[- ]in$/, "Dine-in"],
  [/^takeout$/, "Takeout"],
  [/^weekend\s+brunch$/, "Weekend brunch"],
  [/^sourdough(\s+bread)?$/, "Sourdough bread"],
  [/custom\s+birthday\s+cakes?/, "Custom birthday cakes"],
  [/event\s+catering/, "Event catering"],
  [/^catering(\s+for\s+events)?$/, "Event catering"],
  [/^lawn\s+care$/, "Lawn care"],
  [/^garden\s+maintenance$/, "Garden maintenance"],
  [/^seasonal\s+cleanups?$/, "Seasonal cleanups"],
  [/^hatha(\s+classes?)?$/, "Hatha classes"],
  [/^vinyasa(\s+classes?)?$/, "Vinyasa classes"],
  [/^prenatal(\s+classes?)?$/, "Prenatal classes"],
  [/^emergency\s+repairs?$/, "Emergency repairs"],
  [/^drain\s+cleaning$/, "Drain cleaning"],
  [/^water\s+heater\s+service$/, "Water heater service"],
];

function cleanString(value) {
  if (value == null) return "";
  return String(value).replace(/\s+/g, " ").trim();
}

function toTitleCase(value) {
  const text = cleanString(value);
  if (!text) return "";
  return text
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function stripListConnectorPrefix(phrase) {
  return cleanString(phrase).replace(/^(?:and|or|&)\s+/i, "");
}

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

function stripScheduleTailsFromPrompt(prompt) {
  let text = cleanString(prompt);
  if (!text) return "";

  text = text.replace(/,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s*$/g, "");
  text = text.replace(/\s+in\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s*$/g, "");

  const scheduleTailPatterns = [
    new RegExp(
      `,?\\s*\\b(?:open|opening|hours?)\\b[^.]*?(?:${DAY_RANGE}|\\bweekdays?\\b|\\bweekends?\\b)[^.]*?(?:${TIME_RANGE})?[^.]*$`,
      "i"
    ),
    new RegExp(`,?\\s*(?:${DAY_RANGE})\\s+${TIME_RANGE}\\s*$`, "i"),
    new RegExp(`,?\\s*\\bweekdays\\b[^,]*$`, "i"),
    new RegExp(`,?\\s*\\bweekends\\b[^,]*$`, "i"),
    new RegExp(`,?\\s*${TIME_RANGE}\\s*$`, "i"),
    new RegExp(`,?\\s*(?:${DAY_RANGE})\\s+${TIME_RANGE}`, "gi"),
    new RegExp(`,?\\s*${TIME_RANGE}`, "gi"),
  ];

  for (const pattern of scheduleTailPatterns) {
    text = text.replace(pattern, "");
  }

  return text.replace(/,\s*$/g, "").replace(/\s+$/g, "").trim();
}

function stripBusinessDescriptionLead(prompt) {
  let text = cleanString(prompt);
  if (!text) return "";

  text = text.replace(
    /^(?:create|build|make)?\s*(?:a\s+)?(?:local\s+)?(?:business\s+)?(?:website|web\s*site|site|portfolio)\s+for\s+(?:my|our|a|the)\s+.+?\s*[—–-]\s*/i,
    ""
  );
  text = text.replace(
    /^(?:create|build|make)?\s*(?:a\s+)?(?:local\s+)?(?:business\s+)?(?:website|web\s*site|site|portfolio)\s+for\s+(?:my|our|a|the)\s+/i,
    ""
  );
  text = text.replace(
    /^[A-Za-z][\w\s&'-]{0,60}?\s+(?:company|studio|shop|business)\s+(?:for|with|offering|serving|that offers)\s+/i,
    ""
  );
  text = text.replace(
    /^[A-Za-z][\w\s&'-]{0,60}?\s+(?:website|web\s*site)\s+with\s+/i,
    ""
  );
  text = text.replace(/^[A-Za-z][\w\s&'-]{0,60}?\s+with\s+/i, "");
  text = text.replace(/^.+?\boffering\s+/i, (match) =>
    /(salon|studio|shop|business|bakery|bistro|groom|yoga|dentist|photograph|plumber)/i.test(
      match
    )
      ? ""
      : match
  );
  text = text.replace(/^(?:local\s+)?[a-z][\w\s]{0,40}?\s+-\s+/i, "");
  text = text.replace(/^[A-Za-z][\w\s]{0,40}?\s+for\s+/i, "");
  text = text.replace(/,?\s*\bserving\s+[^.]+$/i, "");
  text = text.replace(/\s+(?:portfolio\s+)?website\.?\s*$/i, "");

  if (/^(?:local\s+)?(?:business|professional)?\s*$/i.test(text)) return "";
  if (/^(?:local\s+)?(?:business|professional)\s+$/i.test(text)) return "";
  if (/^local\s+business\.?$/i.test(text)) return "";
  if (/^(?:local\s+)?[\w\s]{2,50}?\s+(?:portfolio\s+)?website\.?$/i.test(cleanString(prompt))) {
    return "";
  }
  if (
    !/(,|\band\b)/i.test(text) &&
    /^(?:local\s+)?[\w\s]{2,60}?\s+studio\.?$/i.test(text)
  ) {
    return "";
  }

  return text.replace(/^[\s,.-]+/, "").replace(/,\s*and\s*$/i, "").trim();
}

function isScheduleOrLocationFragment(phrase) {
  const raw = cleanString(phrase);
  const lower = raw.toLowerCase();
  if (!lower) return true;
  if (new RegExp(`^${TIME_RANGE}$`, "i").test(lower)) return true;
  if (new RegExp(`^${TIME_TOKEN}$`, "i").test(lower)) return true;
  if (/^(open|opening|closed|hours?|weekdays?|weekends?)$/i.test(lower)) return true;
  if (new RegExp(`^${DAY_RANGE}$`, "i").test(lower)) return true;
  if (/^(?:mon|tue|wed|thu|fri|sat|sun)/i.test(lower) && /\d/.test(lower)) return true;
  if (
    /^[A-Z][a-z]{2,}$/.test(raw) &&
    !/(bread|cake|cater|salon|hair|color|styling|takeout|brunch|dine|hatha|vinyasa|neighborhood)/i.test(
      raw
    )
  ) {
    return true;
  }
  if (/^(our\s+)?neighborhood$/i.test(lower)) return true;
  if (/^and$/i.test(lower)) return true;
  return false;
}

function normalizeOfferingPhrase(phrase) {
  const raw = stripListConnectorPrefix(cleanString(phrase).replace(/[.!?]+$/, ""));
  if (!raw || raw.length > 56) return "";
  if (isScheduleOrLocationFragment(raw)) return "";
  const lower = raw.toLowerCase();
  for (const [pattern, title] of OFFERING_PHRASE_ALIASES) {
    if (pattern.test(lower)) return title;
  }
  const stripped = raw.replace(SERVICE_TITLE_META_RE, " ").replace(/\s+/g, " ").trim();
  if (!stripped) return "";
  if (isScheduleOrLocationFragment(stripped)) return "";
  return toTitleCase(stripped);
}

function splitOfferingsListText(text) {
  const segment = cleanString(text);
  if (!segment) return [];
  return segment
  .split(/\s*,\s*|\s+and\s+|\s+[—–-]\s+/i)
  .map((part) => normalizeOfferingPhrase(part))
  .filter(Boolean);
}

function isMetaBusinessDescriptor(title) {
  const lower = cleanString(title).toLowerCase();
  if (!lower) return true;
  if (lower === "local business") return true;
  if (/^handyman\b/.test(lower)) return true;
  if (/^local\s+repair\s+business$/.test(lower)) return true;
  if (/^(local\s+)?[\w\s]{2,50}\s+(bakery|salon|studio|bistro|practice|business)$/i.test(lower)) {
    return true;
  }
  return false;
}

function runOfferingExtractionPipeline(prompt) {
  const step1 = stripScheduleTailsFromPrompt(prompt);
  const listText = stripBusinessDescriptionLead(step1);
  if (!listText) return [];
  const split = splitOfferingsListText(listText).filter((title) => !isMetaBusinessDescriptor(title));
  return dedupeServiceTitles(split);
}

function industryDefaultOfferingTitles(prompt) {
  const lower = cleanString(prompt).toLowerCase();
  if (/(bakery|bread|pastry|crumb|cake|bake)/.test(lower)) {
    return ["Artisan breads & pastries", "Catering & celebration cakes"];
  }
  if (/(salon|barber|hair|spa|beauty)/.test(lower)) {
    return ["Cuts & styling", "Color & treatments"];
  }
  if (/(restaurant|cafe|café|diner|bistro)/.test(lower)) {
    return ["Dine-in", "Takeout & catering"];
  }
  if (/(landscap|lawn|garden|yard)/.test(lower)) {
    return ["Lawn care", "Landscape design"];
  }
  if (/(dog\s+groom|pet\s+groom|grooming\s+studio|pet\s+care)/.test(lower)) {
    return ["Full grooming", "Add-on services"];
  }
  if (/(yoga|pilates|meditation)/.test(lower)) {
    return ["Group classes", "Private sessions"];
  }
  if (/(photo|photograph)/.test(lower)) {
    return ["Portrait sessions", "Event photography"];
  }
  if (/(dentist|dental)/.test(lower)) {
    return ["Preventive care", "Cosmetic dentistry"];
  }
  if (/(handyman|repair|plumber|hvac|electric)/.test(lower)) {
    return ["Residential repairs", "Scheduled service"];
  }
  const label = inferIndustryLabelFromPrompt(prompt);
  return label ? [`${label} services`, "Everyday services"] : ["Everyday services", "Local favorites"];
}

function inferIndustryLabelFromPrompt(prompt) {
  const lower = cleanString(prompt).toLowerCase();
  if (/(salon|barber|hair|spa|beauty|nail)/.test(lower)) return "Salon";
  if (/(restaurant|cafe|café|diner|bistro|eatery)/.test(lower)) return "Restaurant";
  if (/(landscap|lawn|garden|yard\s+care)/.test(lower)) return "Landscaping";
  if (/(bakery|bread|pastry|cake|bake)/.test(lower)) return "Bakery";
  if (/(dog\s+groom|pet\s+groom|grooming\s+studio|pet\s+care)/.test(lower)) return "Pet grooming";
  if (/(yoga|pilates)/.test(lower)) return "Yoga";
  if (/(photo|photograph)/.test(lower)) return "Photography";
  if (/(dentist|dental)/.test(lower)) return "Dentistry";
  return "";
}

function extractServiceOfferingsFromPrompt(prompt) {
  const fromPipeline = runOfferingExtractionPipeline(prompt);
  if (fromPipeline.length) return fromPipeline;
  return dedupeServiceTitles(industryDefaultOfferingTitles(prompt));
}

module.exports = {
  dedupeServiceTitles,
  extractServiceOfferingsFromPrompt,
  industryDefaultOfferingTitles,
  normalizeOfferingPhrase,
  runOfferingExtractionPipeline,
  stripBusinessDescriptionLead,
  stripScheduleTailsFromPrompt,
};