/**
 * Maps Puck component props (componentRegistry fields) ↔ portfolio section.data
 * consumed by unified block renderers and legacy section editors.
 *
 * Mirrors frontend featureComponentAdapters.js (Puck MIT patterns; not vendored).
 */

const DEFAULT_FORM_FIELDS = Object.freeze({
  showName: true,
  showEmail: true,
  showMessage: true,
});

function copyJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function preserveEditorMeta(existing = {}) {
  const preserved = {};
  if (existing.pageBanner !== undefined) preserved.pageBanner = copyJson(existing.pageBanner);
  if (existing.editorDisplayLabel !== undefined) {
    preserved.editorDisplayLabel = existing.editorDisplayLabel;
  }
  return preserved;
}

function scheduleEntryLabel(entry) {
  const day = String(entry?.day || "").trim().toLowerCase();
  if (!day) return null;
  if (day.startsWith("weekday") || day === "weekdays") return "weekdays";
  if (day.startsWith("sat")) return "saturday";
  if (day.startsWith("sun")) return "sunday";
  if (["monday", "tuesday", "wednesday", "thursday", "friday"].includes(day)) return "weekdays";
  return null;
}

function formatScheduleSlot(entry) {
  if (!entry) return "";
  if (entry.closed) return "Closed";
  const open = String(entry.open || "").trim();
  const close = String(entry.close || "").trim();
  if (open && close) return `${open} – ${close}`;
  return open || close || "";
}

function isPuckGalleryShape(data) {
  return Array.isArray(data?.images) && !Array.isArray(data?.facilityImages) && !Array.isArray(data?.items);
}

function isPuckHoursShape(data) {
  return Array.isArray(data?.schedule);
}

function isPuckTestimonialsShape(data) {
  const items = data?.items;
  if (!Array.isArray(items) || !items.length) return false;
  return items.some((item) => item?.author !== undefined && item?.name === undefined);
}

function contactSectionToPuck(sectionData = {}) {
  const headline =
    sectionData.headline ||
    sectionData.title ||
    sectionData.formTitle ||
    "Get in touch";
  return {
    headline,
    enableForm: sectionData.enableForm !== false,
    submitLabel:
      sectionData.submitLabel ||
      sectionData.submitText ||
      "Send message",
    formFields: {
      ...DEFAULT_FORM_FIELDS,
      ...(sectionData.formFields || {}),
    },
  };
}

function contactPuckToSection(puckProps = {}, existing = {}) {
  const submit = puckProps.submitLabel || existing.submitText || "Send message";
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    headline: puckProps.headline,
    title: puckProps.headline || existing.title,
    formTitle: puckProps.headline || existing.formTitle,
    submitLabel: submit,
    submitText: submit,
    enableForm: puckProps.enableForm !== false,
    formFields: {
      ...DEFAULT_FORM_FIELDS,
      ...(puckProps.formFields || {}),
    },
  };
}

function gallerySectionToPuck(sectionData = {}, template) {
  if (isPuckGalleryShape(sectionData)) {
    return {
      title: sectionData.title || "Gallery",
      images: copyJson(sectionData.images) || [],
    };
  }

  if (template === "handyman") {
    const images = (sectionData.items || [])
      .map((item) => {
        const url =
          item?.imageUrl ||
          item?.beforeImageUrl ||
          item?.afterImageUrl ||
          item?.url ||
          "";
        if (!String(url).trim()) return null;
        return {
          url: String(url).trim(),
          caption: item?.title || item?.subtitle || item?.caption || "",
        };
      })
      .filter(Boolean);
    return {
      title: sectionData.sectionTitle || "Gallery",
      images,
    };
  }

  const images = (sectionData.facilityImages || []).map(({ url, caption }) => ({
    url: url || "",
    caption: caption || "",
  }));

  return {
    title: sectionData.sectionTitle || sectionData.title || "Gallery",
    images,
  };
}

function galleryPuckToSection(puckProps = {}, existing = {}, template) {
  const title = puckProps.title || existing.sectionTitle || "Gallery";
  const images = Array.isArray(puckProps.images) ? puckProps.images : [];

  if (template === "handyman") {
    const items = images.map((img, index) => {
      const prior = existing.items?.[index] || {};
      return {
        ...prior,
        title: img.caption || prior.title || "",
        imageUrl: img.url || prior.imageUrl || "",
      };
    });
    const merged = {
      ...preserveEditorMeta(existing),
      ...existing,
      sectionTitle: title,
      items,
    };
    delete merged.title;
    delete merged.images;
    return merged;
  }

  const merged = {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: title,
    facilityImages: images.map(({ url, caption }) => ({
      url: url || "",
      caption: caption || "",
    })),
  };
  delete merged.title;
  delete merged.images;
  return merged;
}

function isPuckServicesShape(sectionData) {
  return sectionData?.title !== undefined && sectionData?.sectionTitle === undefined;
}

function serviceFeaturesToPuckRows(item = {}) {
  const fromStrings = [...(item.features || []), ...(item.bullets || [])]
    .map((line) => String(line || "").trim())
    .filter(Boolean);
  if (fromStrings.length) {
    return fromStrings.map((text) => ({ text }));
  }
  return (item.features || []).map((row) => ({
    text: typeof row === "string" ? row : row?.text || "",
  }));
}

function puckRowsToServiceFeatures(rows = [], existingItem = {}) {
  const lines = rows.map((row) => String(row?.text || "").trim()).filter(Boolean);
  const out = { features: lines };
  if (existingItem.bullets) {
    out.bullets = lines;
  }
  return out;
}

function servicesSectionToPuck(sectionData = {}) {
  const mapItem = (item) => ({
    title: item?.title || "",
    description: item?.description || "",
    features: serviceFeaturesToPuckRows(item),
  });

  if (isPuckServicesShape(sectionData)) {
    return {
      title: sectionData.title || "Our services",
      items: (sectionData.items || []).map(mapItem),
    };
  }

  return {
    title: sectionData.sectionTitle || "Our services",
    items: (sectionData.items || []).map(mapItem),
  };
}

function servicesPuckToSection(puckProps = {}, existing = {}) {
  const title = puckProps.title || existing.sectionTitle || "Our services";
  const items = (puckProps.items || []).map((item, index) => ({
    ...(existing.items?.[index] || {}),
    title: item?.title || "",
    description: item?.description || "",
    ...puckRowsToServiceFeatures(item?.features, existing.items?.[index] || {}),
  }));
  const merged = {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: title,
    items,
  };
  delete merged.title;
  return merged;
}

function testimonialsSectionToPuck(sectionData = {}) {
  if (isPuckTestimonialsShape(sectionData)) {
    return {
      title: sectionData.title || "What clients say",
      items: copyJson(sectionData.items) || [],
    };
  }

  return {
    title: sectionData.sectionTitle || sectionData.title || "What clients say",
    items: (sectionData.items || []).map((item) => ({
      author: item?.name || item?.author || "",
      quote: item?.quote || "",
      rating: item?.rating ?? 5,
    })),
  };
}

function testimonialsPuckToSection(puckProps = {}, existing = {}) {
  const title = puckProps.title || existing.sectionTitle || "What clients say";
  const items = (puckProps.items || []).map((item, index) => ({
    ...(existing.items?.[index] || {}),
    name: item?.author || "",
    quote: item?.quote || "",
    rating: item?.rating ?? 5,
  }));
  const merged = {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: title,
    items,
  };
  delete merged.title;
  return merged;
}

function hoursSectionToPuck(sectionData = {}) {
  if (isPuckHoursShape(sectionData)) {
    return {
      title: sectionData.title || "Hours",
      timezone: sectionData.timezone || "America/New_York",
      schedule: copyJson(sectionData.schedule) || [],
    };
  }

  const schedule = [];
  if (sectionData.weekdays) {
    schedule.push({
      day: "Weekdays",
      open: sectionData.weekdays,
      close: "",
      closed: false,
    });
  }
  if (sectionData.saturday) {
    schedule.push({
      day: "Saturday",
      open: sectionData.saturday,
      close: "",
      closed: false,
    });
  }
  if (sectionData.sunday) {
    schedule.push({
      day: "Sunday",
      open: sectionData.sunday,
      close: "",
      closed: false,
    });
  }

  return {
    title: sectionData.title || "Hours",
    timezone: sectionData.timezone || "America/New_York",
    schedule,
  };
}

function hoursPuckToSection(puckProps = {}, existing = {}) {
  const next = {
    ...preserveEditorMeta(existing),
    ...existing,
    title: puckProps.title || existing.title,
    timezone: puckProps.timezone || existing.timezone,
  };

  const buckets = { weekdays: "", saturday: "", sunday: "" };
  for (const entry of puckProps.schedule || []) {
    const bucket = scheduleEntryLabel(entry);
    if (!bucket) continue;
    const formatted = formatScheduleSlot(entry);
    if (!formatted) continue;
    if (bucket === "weekdays") buckets.weekdays = formatted;
    else buckets[bucket] = formatted;
  }

  if (buckets.weekdays) next.weekdays = buckets.weekdays;
  if (buckets.saturday) next.saturday = buckets.saturday;
  if (buckets.sunday) next.sunday = buckets.sunday;

  delete next.schedule;
  return next;
}

const SOCIAL_PLATFORM_KEYS = ["github", "twitter", "linkedin", "instagram", "website"];

const DEFAULT_SOCIAL_PLATFORMS = Object.freeze({
  github: true,
  twitter: true,
  linkedin: true,
  instagram: false,
  website: true,
});

function stripSocialUrlFields(obj = {}) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SOCIAL_PLATFORM_KEYS.includes(key) && typeof value === "string") continue;
    if (key === "links" && typeof value === "object") continue;
    out[key] = value;
  }
  return out;
}

function normalizePlatformFlags(platforms = {}) {
  const out = { ...DEFAULT_SOCIAL_PLATFORMS };
  for (const key of SOCIAL_PLATFORM_KEYS) {
    if (platforms[key] === true || platforms[key] === false) {
      out[key] = platforms[key];
    }
  }
  return out;
}

function socialLinksSectionToPuck(sectionData = {}) {
  const title = sectionData.sectionTitle || sectionData.title || "Connect";
  const platforms = normalizePlatformFlags(sectionData.platforms || sectionData.showPlatforms || {});
  return { title, platforms };
}

function socialLinksPuckToSection(puckProps = {}, existing = {}) {
  const title = puckProps.title || existing.sectionTitle || "Connect";
  const merged = {
    ...preserveEditorMeta(existing),
    ...stripSocialUrlFields(existing),
    sectionTitle: title,
    platforms: normalizePlatformFlags(puckProps.platforms),
    linkSource: "socialLinksModule",
  };
  delete merged.title;
  delete merged.showPlatforms;
  delete merged.links;
  for (const key of SOCIAL_PLATFORM_KEYS) {
    delete merged[key];
  }
  return merged;
}

function qrCodeSectionToPuck(sectionData = {}) {
  return {
    title: sectionData.sectionTitle || sectionData.title || "Scan to visit",
    target: sectionData.target || "",
    size: sectionData.size ?? 160,
    caption: sectionData.caption || "",
  };
}

function qrCodePuckToSection(puckProps = {}, existing = {}) {
  const merged = {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.title || existing.sectionTitle || "Scan to visit",
    target: puckProps.target ?? existing.target ?? "",
    size: puckProps.size ?? existing.size ?? 160,
    caption: puckProps.caption || existing.caption || "",
  };
  delete merged.title;
  return merged;
}

function voucherOfferSectionToPuck(sectionData = {}) {
  return {
    title: sectionData.sectionTitle || sectionData.title || "Special offer",
    voucherId: sectionData.userVoucherId || sectionData.voucherId || "",
    description: sectionData.description || "",
    cta: sectionData.cta || sectionData.ctaLabel || "Learn more",
    ctaUrl: sectionData.ctaUrl || "",
  };
}

function bookingRequestSectionToPuck(sectionData = {}) {
  const services = Array.isArray(sectionData.services)
    ? sectionData.services.map((entry) => ({
        name: typeof entry === "string" ? entry : entry?.name || "",
      }))
    : [];
  return {
    sectionTitle: sectionData.sectionTitle || sectionData.title || "Request a time",
    intro: sectionData.intro || "",
    services,
    minNoticeHours:
      sectionData.minNoticeHours !== undefined ? sectionData.minNoticeHours : 24,
    daysAheadMax: sectionData.daysAheadMax !== undefined ? sectionData.daysAheadMax : 30,
    timezone: sectionData.timezone || "America/New_York",
    confirmationText: sectionData.confirmationText || "",
  };
}

function blogSectionToPuck(sectionData = {}) {
  const banner = sectionData.pageBanner && typeof sectionData.pageBanner === "object"
    ? sectionData.pageBanner
    : null;
  return {
    sectionTitle:
      sectionData.sectionTitle ||
      (typeof banner?.title === "string" ? banner.title : "") ||
      "Blog",
    sectionSubtitle:
      sectionData.sectionSubtitle ||
      (typeof banner?.subtitle === "string" ? banner.subtitle : "") ||
      "",
    readMoreText: sectionData.readMoreText || "Read More",
    viewAllText: sectionData.viewAllText || "View All Posts",
    posts: Array.isArray(sectionData.posts) ? copyJson(sectionData.posts) : [],
  };
}

function projectsSectionToPuck(sectionData = {}) {
  return {
    sectionTitle: sectionData.sectionTitle || "Projects",
    items: Array.isArray(sectionData.items) ? copyJson(sectionData.items) : [],
  };
}

function projectsPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    items: copyJson(puckProps.items || []),
  };
}

function certificationsSectionToPuck(sectionData = {}) {
  return {
    sectionTitle: sectionData.sectionTitle || "Certifications",
    items: Array.isArray(sectionData.items) ? copyJson(sectionData.items) : [],
  };
}

function certificationsPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    items: copyJson(puckProps.items || []),
  };
}

function clientLogosSectionToPuck(sectionData = {}) {
  return {
    sectionTitle: sectionData.sectionTitle || "Trusted by",
    sectionIntro: sectionData.sectionIntro || "",
    items: Array.isArray(sectionData.items) ? copyJson(sectionData.items) : [],
  };
}

function clientLogosPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    sectionIntro: puckProps.sectionIntro ?? existing.sectionIntro ?? "",
    items: copyJson(puckProps.items || []),
  };
}

function stringListToPuckEntries(list) {
  if (!Array.isArray(list)) return [];
  return list.map((entry) => ({
    entry: typeof entry === "string" ? entry : entry?.entry ?? "",
  }));
}

function puckEntriesToStringList(list) {
  if (!Array.isArray(list)) return [];
  return list.map((item) => (typeof item === "string" ? item : item?.entry ?? ""));
}

function caseStudySectionToPuck(sectionData = {}) {
  return {
    title: sectionData.title || "",
    client: sectionData.client || "",
    industry: sectionData.industry || "",
    challenge: sectionData.challenge || "",
    solution: sectionData.solution || "",
    outcome: sectionData.outcome || "",
    tools: stringListToPuckEntries(sectionData.tools),
    metrics: stringListToPuckEntries(sectionData.metrics),
    link: sectionData.link || "",
  };
}

function processSectionToPuck(sectionData = {}) {
  const steps = Array.isArray(sectionData.steps)
    ? copyJson(sectionData.steps)
    : Array.isArray(sectionData.items)
      ? copyJson(sectionData.items)
      : [];
  return {
    sectionTitle: sectionData.sectionTitle || "Our Simple Process",
    steps,
  };
}

function processPuckToSection(puckProps = {}, existing = {}) {
  const next = {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    steps: copyJson(puckProps.steps || []),
  };
  delete next.items;
  return next;
}

function languagesSectionToPuck(sectionData = {}) {
  return {
    sectionTitle: sectionData.sectionTitle || "Languages",
    items: Array.isArray(sectionData.items) ? copyJson(sectionData.items) : [],
  };
}

function languagesPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    items: copyJson(puckProps.items || []),
  };
}

function caseStudyPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    title: puckProps.title ?? existing.title ?? "",
    client: puckProps.client ?? existing.client ?? "",
    industry: puckProps.industry ?? existing.industry ?? "",
    challenge: puckProps.challenge ?? existing.challenge ?? "",
    solution: puckProps.solution ?? existing.solution ?? "",
    outcome: puckProps.outcome ?? existing.outcome ?? "",
    tools: puckEntriesToStringList(puckProps.tools ?? existing.tools),
    metrics: puckEntriesToStringList(puckProps.metrics ?? existing.metrics),
    link: puckProps.link ?? existing.link ?? "",
  };
}

function teamSectionToPuck(sectionData = {}) {
  return {
    sectionTitle: sectionData.sectionTitle || "Our team",
    sectionIntro: sectionData.sectionIntro || "",
    items: Array.isArray(sectionData.items) ? copyJson(sectionData.items) : [],
  };
}

function teamPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    sectionIntro: puckProps.sectionIntro ?? existing.sectionIntro ?? "",
    items: copyJson(puckProps.items || []),
  };
}

function statsSectionToPuck(sectionData = {}) {
  const defaultVisibility = {
    yearsExperience: true,
    patientsServed: true,
    successRate: true,
    doctorsCount: true,
  };
  const visibility =
    sectionData.visibility && typeof sectionData.visibility === "object"
      ? { ...defaultVisibility, ...copyJson(sectionData.visibility) }
      : defaultVisibility;
  return {
    yearsExperience: sectionData.yearsExperience ?? "0",
    patientsServed: sectionData.patientsServed ?? "0",
    successRate: sectionData.successRate ?? "0",
    doctorsCount: sectionData.doctorsCount ?? "0",
    visibility,
    showStatsSection: sectionData.showStatsSection !== false,
  };
}

function statsPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    yearsExperience: puckProps.yearsExperience ?? existing.yearsExperience ?? "0",
    patientsServed: puckProps.patientsServed ?? existing.patientsServed ?? "0",
    successRate: puckProps.successRate ?? existing.successRate ?? "0",
    doctorsCount: puckProps.doctorsCount ?? existing.doctorsCount ?? "0",
    visibility:
      puckProps.visibility !== undefined
        ? copyJson(puckProps.visibility)
        : existing.visibility,
    showStatsSection:
      puckProps.showStatsSection !== undefined
        ? puckProps.showStatsSection
        : existing.showStatsSection !== undefined
          ? existing.showStatsSection
          : true,
  };
}

function videoEmbedSectionToPuck(sectionData = {}) {
  return {
    sectionTitle: sectionData.sectionTitle || "Featured video",
    title: sectionData.title || "",
    description: sectionData.description || "",
    provider: sectionData.provider || "",
    embedUrl: sectionData.embedUrl || "",
    videoUrl: sectionData.videoUrl || "",
    posterImageUrl: sectionData.posterImageUrl || "",
  };
}

function videoEmbedPuckToSection(puckProps = {}, existing = {}) {
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    title: puckProps.title ?? existing.title ?? "",
    description: puckProps.description ?? existing.description ?? "",
    provider: puckProps.provider ?? existing.provider ?? "",
    embedUrl: puckProps.embedUrl ?? existing.embedUrl ?? "",
    videoUrl: puckProps.videoUrl ?? existing.videoUrl ?? "",
    posterImageUrl: puckProps.posterImageUrl ?? existing.posterImageUrl ?? "",
  };
}

function blogPuckToSection(puckProps = {}, existing = {}) {
  const merged = {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle ?? existing.sectionTitle,
    sectionSubtitle: puckProps.sectionSubtitle ?? existing.sectionSubtitle ?? "",
    readMoreText: puckProps.readMoreText ?? existing.readMoreText ?? "Read More",
    viewAllText: puckProps.viewAllText ?? existing.viewAllText ?? "View All Posts",
    posts: copyJson(puckProps.posts || []),
  };
  delete merged.title;
  return merged;
}

function bookingRequestPuckToSection(puckProps = {}, existing = {}) {
  const services = (puckProps.services || [])
    .map((entry) => String(entry?.name || entry || "").trim())
    .filter(Boolean);
  return {
    ...preserveEditorMeta(existing),
    ...existing,
    sectionTitle: puckProps.sectionTitle || existing.sectionTitle || "Request a time",
    intro: puckProps.intro || "",
    services,
    minNoticeHours:
      puckProps.minNoticeHours !== undefined
        ? puckProps.minNoticeHours
        : existing.minNoticeHours ?? 24,
    daysAheadMax:
      puckProps.daysAheadMax !== undefined ? puckProps.daysAheadMax : existing.daysAheadMax ?? 30,
    timezone: puckProps.timezone || existing.timezone || "America/New_York",
    confirmationText: puckProps.confirmationText || existing.confirmationText || "",
  };
}

function voucherOfferPuckToSection(puckProps = {}, existing = {}) {
  const voucherId = puckProps.voucherId || existing.userVoucherId || existing.voucherId || "";
  return {
    ...preserveEditorMeta(existing),
    sectionTitle: puckProps.title || existing.sectionTitle || "Special offer",
    userVoucherId: voucherId,
    description: puckProps.description ?? "",
    cta: puckProps.cta || "Learn more",
    ctaUrl: puckProps.ctaUrl || "",
  };
}

const ADAPTERS = {
  ContactLeadForm: {
    toPuck: contactSectionToPuck,
    toSection: contactPuckToSection,
  },
  Gallery: {
    toPuck: gallerySectionToPuck,
    toSection: galleryPuckToSection,
  },
  Services: {
    toPuck: servicesSectionToPuck,
    toSection: servicesPuckToSection,
  },
  Testimonials: {
    toPuck: testimonialsSectionToPuck,
    toSection: testimonialsPuckToSection,
  },
  BusinessHours: {
    toPuck: hoursSectionToPuck,
    toSection: hoursPuckToSection,
  },
  SocialLinks: {
    toPuck: socialLinksSectionToPuck,
    toSection: socialLinksPuckToSection,
  },
  QrCode: {
    toPuck: qrCodeSectionToPuck,
    toSection: qrCodePuckToSection,
  },
  VoucherOffer: {
    toPuck: voucherOfferSectionToPuck,
    toSection: voucherOfferPuckToSection,
  },
  BookingRequest: {
    toPuck: bookingRequestSectionToPuck,
    toSection: bookingRequestPuckToSection,
  },
  Blog: {
    toPuck: blogSectionToPuck,
    toSection: blogPuckToSection,
  },
  VideoEmbed: {
    toPuck: videoEmbedSectionToPuck,
    toSection: videoEmbedPuckToSection,
  },
  Team: {
    toPuck: teamSectionToPuck,
    toSection: teamPuckToSection,
  },
  Stats: {
    toPuck: statsSectionToPuck,
    toSection: statsPuckToSection,
  },
  Projects: {
    toPuck: projectsSectionToPuck,
    toSection: projectsPuckToSection,
  },
  Certifications: {
    toPuck: certificationsSectionToPuck,
    toSection: certificationsPuckToSection,
  },
  ClientLogos: {
    toPuck: clientLogosSectionToPuck,
    toSection: clientLogosPuckToSection,
  },
  CaseStudy: {
    toPuck: caseStudySectionToPuck,
    toSection: caseStudyPuckToSection,
  },
  Process: {
    toPuck: processSectionToPuck,
    toSection: processPuckToSection,
  },
  Languages: {
    toPuck: languagesSectionToPuck,
    toSection: languagesPuckToSection,
  },
};

function sectionDataToPuckProps(puckType, sectionData, template) {
  const adapter = ADAPTERS[puckType];
  if (!adapter) return copyJson(sectionData) || {};
  if (puckType === "Gallery") return adapter.toPuck(sectionData || {}, template);
  return adapter.toPuck(sectionData || {});
}

function puckPropsToSectionData(puckType, puckProps, template, existingSectionData = {}) {
  const adapter = ADAPTERS[puckType];
  const stripped = { ...puckProps };
  delete stripped.id;
  if (!adapter) return { ...existingSectionData, ...stripped };
  if (puckType === "Gallery") return adapter.toSection(stripped, existingSectionData, template);
  return adapter.toSection(stripped, existingSectionData);
}

module.exports = {
  sectionDataToPuckProps,
  puckPropsToSectionData,
  contactSectionToPuck,
  contactPuckToSection,
  gallerySectionToPuck,
  galleryPuckToSection,
  servicesSectionToPuck,
  servicesPuckToSection,
  testimonialsSectionToPuck,
  testimonialsPuckToSection,
  hoursSectionToPuck,
  hoursPuckToSection,
  socialLinksSectionToPuck,
  socialLinksPuckToSection,
  qrCodeSectionToPuck,
  qrCodePuckToSection,
  voucherOfferSectionToPuck,
  voucherOfferPuckToSection,
  bookingRequestSectionToPuck,
  bookingRequestPuckToSection,
  blogSectionToPuck,
  blogPuckToSection,
};