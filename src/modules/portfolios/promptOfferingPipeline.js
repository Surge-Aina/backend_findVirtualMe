const SERVICE_TITLE_META_RE =
  /\b(website|web\s*site|portfolio|homepage|home\s*page|landing\s*page|online|create|build|make)\b/gi;

const OFFERING_LIST_FOR_RE = /\s+for\s+(?=[^,]+(?:,|\s+and\s+))/i;

const BUSINESS_NAME_LIST_BOUNDARY_RE =
  new RegExp(
    `\\s+(?:offering|with|serving|that\\s+offers?|specializing\\s+in)\\b|${OFFERING_LIST_FOR_RE.source}|,|\\s+[—–]\\s+|\\s+-\\s+`,
    "i"
  );

function stripLeadingForFromOfferingText(text) {
  return cleanString(text).replace(/^\s*for\s+/i, "");
}

const BUSINESS_INDUSTRY_TAIL =
  "(?:salon|company|studio|shop|business|agency|clinic|practice|detailing|bakery|bistro|florist|trainer|photographer)";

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
  [/^sourdough$/, "Sourdough"],
  [/^sourdough\s+bread$/, "Sourdough bread"],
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
  [/^interior\s+cleaning$/, "Interior cleaning"],
  [/^ceramic\s+coating$/, "Ceramic coating"],
  [/^bouquets?$/, "Bouquets"],
  [/^wedding\s+flowers?$/, "Wedding flowers"],
  [/^plant\s+delivery$/, "Plant delivery"],
  [/^math(\s+tutoring)?$/, "Math tutoring"],
  [/^science(\s+tutoring)?$/, "Science tutoring"],
  [/^croissants?$/, "Croissants"],
  [/^sourdough$/, "Sourdough"],
  [/^custom\s+cakes?$/, "Custom cakes"],
  [/^1:1\s+sessions?$/, "1:1 sessions"],
  [/^group\s+classes?$/, "Group classes"],
  [/^nutrition\s+plans?$/, "Nutrition plans"],
  [/^espresso$/, "Espresso"],
  [/^pastries?$/, "Pastries"],
  [/^weddings?$/, "Weddings"],
  [/^birthdays?$/, "Birthdays"],
  [/^teeth\s+whitening$/, "Teeth whitening"],
  [/^sports\s+injuries$/, "Sports injuries"],
  [/^back\s+pain$/, "Back pain"],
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

function trimBusinessNameCandidate(raw) {
  const text = cleanString(raw).replace(/^["«]|["»]$/g, "");
  if (!text) return "";
  const boundary = text.search(BUSINESS_NAME_LIST_BOUNDARY_RE);
  const name = boundary >= 0 ? text.slice(0, boundary) : text;
  return cleanString(name.replace(/[.!?]+$/, ""));
}

function extractPromptBusinessName(prompt) {
  const text = cleanString(prompt);
  const named = text.match(/\b(?:called|named)\s+(.+)$/i);
  if (!named?.[1]) return "";
  const candidate = trimBusinessNameCandidate(named[1]);
  if (!candidate) return "";
  return toTitleCase(candidate);
}

function stripCalledOrNamedClauses(text) {
  let result = cleanString(text);
  const businessName = extractPromptBusinessName(result);
  if (businessName) {
    const escaped = businessName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(
      new RegExp(`\\b(?:called|named)\\s+${escaped}\\s*`, "i"),
      " "
    );
  } else {
    result = result.replace(/\s*,?\s*\b(?:called|named)\s+[^,]+?(?=\s+[—–]\s+|,|$)/gi, "");
  }
  result = result.replace(/\s*,?\s*\boffering\s+/gi, " ");
  result = result.replace(/\s*,?\s*\bspecializing\s+in\s+/gi, " ");
  result = result.replace(/^\s*[A-Za-z][\w\s&'-]{0,24}?\s+(?:bakery|bistro|cafe|café|shop|salon)\s+/i, "");
  result = result.replace(/^\s*(?:offering|specializing\s+in)\s+/i, "");
  return result.replace(/\s+/g, " ").trim();
}

function stripScheduleTailsFromPrompt(prompt) {
  let text = cleanString(prompt);
  if (!text) return "";

  text = text.replace(/,\s*grades?\s+\d+\s*[-–]\s*\d+\s*$/i, "");
  text = text.replace(/,\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s*$/g, "");
  text = text.replace(/\s+in\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s*$/g, "");
  text = text.replace(/\bin\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/g, "");

  const scheduleTailPatterns = [
    new RegExp(
      `,?\\s*\\b(?:open|opening|hours?)\\b[^.]*?(?:${DAY_RANGE}|\\bweekdays\\b|\\bweekends\\b)[^.]*?(?:${TIME_RANGE})?[^.]*$`,
      "i"
    ),
    new RegExp(`,?\\s*(?:${DAY_RANGE})\\s+${TIME_RANGE}\\s*$`, "i"),
    new RegExp(`,?\\s*\\bweekdays\\b[^,]*$`, "i"),
    new RegExp(`,?\\s*\\bweekends\\b[^,]*$`, "i"),
    new RegExp(`,?\\s*${TIME_RANGE}\\s*$`, "i"),
    new RegExp(`,?\\s*(?:${DAY_RANGE})\\s+${TIME_RANGE}`, "gi"),
    new RegExp(`,?\\s*${TIME_RANGE}`, "gi"),
    /,?\s*\bopen\s+daily\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*-\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)/gi,
    /,?\s*\b(?:open\s+)?(?:daily|every\s+day)\b[^,]*$/gi,
  ];

  for (const pattern of scheduleTailPatterns) {
    text = text.replace(pattern, "");
  }

  return text.replace(/,\s*$/g, "").replace(/\s+$/g, "").trim();
}

function stripEmDashBusinessLead(text) {
  const trimmed = cleanString(text);
  const match =
    trimmed.match(/^(.+?)\s+[—–]\s+(.+)$/) || trimmed.match(/^(.+?)\s+-\s+(.+)$/);
  if (!match) return trimmed;
  const after = match[2];
  if (!/(,|\band\b)/i.test(after)) return trimmed;
  if (isScheduleOrLocationFragment(after)) return trimmed;
  return after.trim();
}

function stripBusinessDescriptionLead(prompt) {
  let text = cleanString(prompt);
  if (!text) return "";

  text = stripCalledOrNamedClauses(text);

  text = text.replace(
    /^(?:create|build|make)\s+(?:a\s+)?(?:local\s+)?(?:business\s+)?(?:website|web\s*site|site|portfolio)\s+for\s+(?:my|our|a|the)\s+/i,
    ""
  );
  text = text.replace(
    /^(?:website|web\s*site|site|portfolio)\s+for\s+(?:my|our|a|the)\s+.+?\s*[—–-]\s*/i,
    ""
  );
  text = text.replace(/^(?:website|web\s*site|site|portfolio)\s+for\s+(?:my|our|a|the)\s+/i, "");
  text = text.replace(
    /^[A-Za-z][\w\s&'-]{0,60}?\s+(?:company|studio|shop|business)\s+(?:for|with|offering|serving|that offers)\s+/i,
    ""
  );
  text = text.replace(
    /^[A-Za-z][\w\s&'-]{0,60}?\s+(?:website|web\s*site)\s+(?:with|offering)\s+/i,
    ""
  );
  text = text.replace(/^[A-Za-z][\w\s&'-]{0,60}?\s+with\s+/i, "");
  text = text.replace(/^.+?\boffering\s+/i, (match) =>
    /(salon|studio|shop|business|bakery|bistro|groom|yoga|dentist|photograph|plumber|florist|tutor|trainer|physio|physiotherapy|clinic)/i.test(
      match
    )
      ? ""
      : match
  );
  text = text.replace(/^.+?\bspecializing\s+in\s+/i, (match) =>
    /(bakery|bistro|cafe|café|shop|salon|studio)/i.test(match) ? "" : match
  );
  text = text.replace(
    /^[A-Za-z][\w\s]{0,50}?\s+trainer\s+(?:offering\s+)?/i,
    ""
  );
  text = text.replace(/^(?:local\s+)?[a-z][\w\s]{0,40}?\s+-\s+/i, "");
  text = text.replace(/^[A-Za-z][\w\s]{0,40}?\s+for\s+/i, "");
  text = text.replace(/,?\s*\bserving\s+[^.]+$/i, "");
  text = text.replace(/\s+(?:portfolio\s+)?website\.?\s*$/i, "");

  text = stripEmDashBusinessLead(text);
  text = text.replace(
    /^(?:local\s+)?(?:family\s+)?(?:photography\s+studio|yoga\s+studio|dog\s+grooming\s+studio|physiotherapy\s+clinic|landscaping\s+company|dental\s+practice|hair\s+salon|coffee\s+shop)\s+/i,
    ""
  );
  text = text.replace(
    /^(?:family\s+)?(?:dentist|florist|bakery|bistro|cafe|café|plumber)\s+/i,
    ""
  );

  if (/^(?:local\s+)?(?:business|professional)?\s*$/i.test(text)) return "";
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
  if (!/(,|\band\b)/i.test(text) && isIndustryBusinessDescriptorPhrase(text)) {
    return "";
  }
  if (!/(,|\band\b)/i.test(text) && isIndustryRoleOnlyPhrase(text)) {
    return "";
  }

  return stripLeadingForFromOfferingText(
    text
      .replace(/^[\s,.—–-]+/, "")
      .replace(/,\s*and\s*$/i, "")
      .trim()
  );
}

function isIndustryRoleOnlyPhrase(text) {
  const lower = cleanString(text).toLowerCase();
  if (!lower || /(,|\band\b)/.test(lower)) return false;
  return (
    /^(wedding\s+)?photographer$/.test(lower) ||
    /^personal\s+trainer$/.test(lower) ||
    /^wedding\s+photograph(er|y)$/.test(lower)
  );
}

function isScheduleOrLocationFragment(phrase) {
  const raw = cleanString(phrase);
  const lower = raw.toLowerCase();
  if (!lower) return true;
  if (new RegExp(`^${TIME_RANGE}$`, "i").test(lower)) return true;
  if (new RegExp(`^${TIME_TOKEN}$`, "i").test(lower)) return true;
  if (/^(open|opening|closed|hours?|weekdays?|weekends?)$/i.test(lower)) return true;
  if (new RegExp(`^${DAY_RANGE}$`, "i").test(lower)) return true;
  if (/^grades?\s+\d+\s*[-–]\s*\d+$/i.test(lower)) return true;
  if (/^(?:mon|tue|wed|thu|fri|sat|sun)/i.test(lower) && /\d/.test(lower)) return true;
  if (
    /^[A-Z][a-z]{2,}$/.test(raw) &&
    !/(bread|cake|cater|salon|hair|color|styling|takeout|brunch|dine|hatha|vinyasa|neighborhood|mumbai)/i.test(
      raw
    )
  ) {
    return true;
  }
  if (/^(our\s+)?neighborhood$/i.test(lower)) return true;
  if (/^and$/i.test(lower)) return true;
  if (/^wi[- ]?fi$/i.test(lower)) return true;
  if (/^open\s+daily$/i.test(lower)) return true;
  if (/^(?:licensed|insured|bonded)(?:\s+and\s+(?:licensed|insured|bonded))*$/i.test(lower)) {
    return true;
  }
  return false;
}

function isIndustryBusinessDescriptorPhrase(text) {
  const lower = cleanString(text).toLowerCase();
  if (!lower) return true;
  if (lower === "local business") return true;
  if (/\b(called|named|website)\b/.test(lower)) return true;
  if (new RegExp(`\\b${BUSINESS_INDUSTRY_TAIL}\\b`).test(lower) && !/(,|\band\b)/.test(lower)) {
    return true;
  }
  if (/^(?:local\s+)?[\w\s]{2,60}\s+(?:cleaning\s+company|car\s+detailing|detailing)$/i.test(lower)) {
    return true;
  }
  if (/^(personal\s+trainer|wedding\s+photographer|coffee\s+shop)(\s+called\s+.+)?$/i.test(lower)) {
    return true;
  }
  if (isIndustryRoleOnlyPhrase(lower)) return true;
  if (/^handyman\b/.test(lower)) return true;
  return false;
}

function normalizeOfferingPhrase(phrase) {
  const raw = stripListConnectorPrefix(
    stripLeadingForFromOfferingText(
      cleanString(phrase)
        .replace(/[.!?]+$/, "")
        .replace(/^[\s—–-]+/, "")
    )
  );
  if (!raw || raw.length > 56) return "";
  if (isScheduleOrLocationFragment(raw)) return "";
  const lower = raw.toLowerCase();
  for (const [pattern, title] of OFFERING_PHRASE_ALIASES) {
    if (pattern.test(lower)) return title;
  }
  const stripped = raw.replace(SERVICE_TITLE_META_RE, " ").replace(/\s+/g, " ").trim();
  if (!stripped) return "";
  if (isScheduleOrLocationFragment(stripped)) return "";
  if (isIndustryBusinessDescriptorPhrase(stripped)) return "";
  return toTitleCase(stripped);
}

function splitOfferingsListText(text) {
  const segment = cleanString(text);
  if (!segment) return [];
  return segment
    .split(/\s*,\s*|\s+and\s+|\s+[—–]\s+|\s+-\s+/i)
    .map((part) => normalizeOfferingPhrase(part))
    .filter(Boolean);
}

function addBusinessLeakKey(keys, phrase) {
  const key = normalizeServiceTitleKey(phrase);
  if (!key || key.split(" ").filter(Boolean).length > 7) return;
  keys.add(key);
}

function collectBusinessLeakKeys(prompt) {
  const keys = new Set();
  const text = stripScheduleTailsFromPrompt(prompt);
  const businessName = extractPromptBusinessName(prompt);
  if (businessName) addBusinessLeakKey(keys, businessName);

  const emLead =
    text.match(/^([^,—–-]{3,60}?)\s+[—–]\s+/) || text.match(/^([^,—–-]{3,60}?)\s+-\s+/);
  if (emLead?.[1] && !/(,|\band\b)/i.test(emLead[1])) {
    addBusinessLeakKey(keys, emLead[1]);
  }

  const descriptorPatterns = [
    /\b(local\s+cleaning\s+company)\b/i,
    /\b(mobile\s+car\s+detailing)\b/i,
    /\b(hair\s+salon)\b/i,
    /\b(yoga\s+studio)\b/i,
    /\b(dog\s+grooming\s+studio)\b/i,
    new RegExp(`\\b((?:local\\s+)?[\\w]{1,24}\\s+${BUSINESS_INDUSTRY_TAIL})\\b`, "i"),
  ];
  for (const pattern of descriptorPatterns) {
    const match = text.match(pattern);
    if (match?.[1]) addBusinessLeakKey(keys, match[1]);
  }

  const forSegment = text.match(
    /\b(?:for\s+)?(?:a\s+|my\s+|our\s+|the\s+)?(?:local\s+)?([\w\s]{2,40}?)\s+(?:called|named)\b/i
  );
  if (forSegment?.[1]) addBusinessLeakKey(keys, forSegment[1]);

  return [...keys].filter(Boolean);
}

function offeringLeaksBusinessContext(title, leakKeys) {
  const key = normalizeServiceTitleKey(title);
  if (!key) return true;
  const keyWords = key.split(" ").filter(Boolean).length;
  for (const leak of leakKeys) {
    if (!leak) continue;
    const leakWords = leak.split(" ").filter(Boolean).length;
    if (key === leak) return true;
    if (keyWords <= 4 && leak.includes(key) && leakWords <= 6) return true;
    if (leakWords <= 4 && key.includes(leak) && keyWords <= 6 && leakWords >= 2) return true;
  }
  if (/\b(website|called|named|create|portfolio)\b/i.test(title)) return true;
  if (isIndustryBusinessDescriptorPhrase(title)) return true;
  if (
    new RegExp(
      `^(?:local\\s+|mobile\\s+)?[\\w\\s]{2,60}\\s+(?:${BUSINESS_INDUSTRY_TAIL}|cleaning\\s+company|car\\s+detailing|detailing)$`,
      "i"
    ).test(title)
  ) {
    return true;
  }
  return false;
}

function filterLeakedOfferings(titles, prompt) {
  const leakKeys = collectBusinessLeakKeys(prompt);
  return titles.filter((title) => !offeringLeaksBusinessContext(title, leakKeys));
}

function runOfferingExtractionPipeline(prompt) {
  const step1 = stripScheduleTailsFromPrompt(prompt);
  const listText = stripBusinessDescriptionLead(step1);
  if (!listText) return [];
  if (!/(,|\band\b)/i.test(listText) && (isIndustryBusinessDescriptorPhrase(listText) || isIndustryRoleOnlyPhrase(listText))) {
    return [];
  }
  const split = splitOfferingsListText(listText);
  const filtered = filterLeakedOfferings(split, prompt);
  return dedupeServiceTitles(filtered);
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
  if (/(wedding\s+photographer|wedding\s+photograph|photographer|photograph)/.test(lower)) {
    return ["Wedding photography", "Engagement shoots", "Photo albums"];
  }
  if (/(personal\s+trainer|fitness\s+coach|\bfitness\b)/.test(lower)) {
    return ["1:1 sessions", "Group classes", "Nutrition plans"];
  }
  if (/(physio|physiotherapy)/.test(lower)) {
    return ["Sports injury care", "Back pain treatment", "Rehab programs"];
  }
  if (/(coffee\s+shop|coffee\s+house)/.test(lower)) {
    return ["Espresso", "Pastries", "Light bites"];
  }
  if (/(dentist|dental)/.test(lower)) {
    return ["Preventive care", "Cosmetic dentistry"];
  }
  if (/(florist|bouquet|wedding\s+flowers|plant\s+delivery)/.test(lower)) {
    return ["Bouquets", "Wedding flowers", "Plant delivery"];
  }
  if (/(tutor|tutoring|math|science)/.test(lower)) {
    return ["Math tutoring", "Science tutoring"];
  }
  if (/(car\s+detail|auto\s+detail|detailing|ceramic\s+coating)/.test(lower)) {
    return ["Interior cleaning", "Ceramic coating", "Exterior wash"];
  }
  if (/(cleaning\s+company|house\s+clean|maid|janitorial)/.test(lower)) {
    return ["Home cleaning", "Deep cleaning", "Move-out cleaning"];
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
  if (/(wedding\s+photographer|wedding\s+photograph|photographer|photograph)/.test(lower)) return "Photography";
  if (/(personal\s+trainer|fitness)/.test(lower)) return "Personal training";
  if (/(physio|physiotherapy)/.test(lower)) return "Physiotherapy";
  if (/(coffee\s+shop|coffee\s+house)/.test(lower)) return "Coffee shop";
  if (/(dentist|dental)/.test(lower)) return "Dentistry";
  if (/(florist|bouquet)/.test(lower)) return "Florist";
  if (/(tutor|tutoring)/.test(lower)) return "Tutoring";
  return "";
}

function extractServiceOfferingsFromPrompt(prompt) {
  const fromPipeline = runOfferingExtractionPipeline(prompt);
  if (fromPipeline.length) return fromPipeline;
  return dedupeServiceTitles(industryDefaultOfferingTitles(prompt));
}

module.exports = {
  collectBusinessLeakKeys,
  dedupeServiceTitles,
  extractPromptBusinessName,
  extractServiceOfferingsFromPrompt,
  filterLeakedOfferings,
  industryDefaultOfferingTitles,
  normalizeOfferingPhrase,
  runOfferingExtractionPipeline,
  stripBusinessDescriptionLead,
  stripScheduleTailsFromPrompt,
};