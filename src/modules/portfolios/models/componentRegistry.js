const { BLOCK_TYPES } = require("./blockTypes");
const { isFeatureComponentBookingEnabled } = require("../../../shared/config/featureComponentBooking");
const { isFeatureComponentFaqEnabled } = require("../../../shared/config/featureComponentFaq");
const { isFeatureComponentBlogEnabled } = require("../../../shared/config/featureComponentBlog");
const { isComponentVideoEnabled } = require("../../../shared/config/featureComponentVideo");
const { isComponentTeamEnabled } = require("../../../shared/config/featureComponentTeam");
const { isComponentStatsEnabled } = require("../../../shared/config/featureComponentStats");
const { isComponentProjectsEnabled } = require("../../../shared/config/featureComponentProjects");
const { isComponentCertificationsEnabled } = require("../../../shared/config/featureComponentCertifications");
const { isComponentClientLogosEnabled } = require("../../../shared/config/featureComponentClientLogos");
const { isFeatureComponentCaseStudyEnabled } = require("../../../shared/config/featureComponentCaseStudy");
const { isComponentProcessEnabled } = require("../../../shared/config/featureComponentProcess");
const { isComponentLanguagesEnabled } = require("../../../shared/config/featureComponentLanguages");

/**
 * Feature component registry shaped for Puck (https://github.com/puckeditor/puck, MIT).
 * Each entry is a serializable ComponentConfig (fields, defaultProps, label; no render).
 * Client apps supply render() when passing config to <Puck /> or <Render />.
 */
const UNIFIED_SITE_TEMPLATES = Object.freeze([
  "healthcare",
  "handyman",
  "projectManager",
  "dataScientist",
  "agent",
]);

const REGISTRY_VERSION = "1.0.0";

const PUCK_REFERENCE = Object.freeze({
  name: "Puck",
  url: "https://github.com/puckeditor/puck",
  license: "MIT",
  docs: "https://puckeditor.com/docs/api-reference/configuration/component-config",
});

const LEGACY_TYPE_ALIASES = Object.freeze({
  contactLeadForm: "ContactLeadForm",
  gallery: "Gallery",
  services: "Services",
  testimonials: "Testimonials",
  businessHours: "BusinessHours",
  socialLinks: "SocialLinks",
  qrCode: "QrCode",
  voucherOffer: "VoucherOffer",
  bookingRequest: "BookingRequest",
  faq: "Faq",
  blog: "Blog",
  videoEmbed: "VideoEmbed",
  team: "Team",
  stats: "Stats",
  projects: "Projects",
  certifications: "Certifications",
  clientLogos: "ClientLogos",
  client_logos: "ClientLogos",
  caseStudy: "CaseStudy",
  process: "Process",
  languages: "Languages",
});

const ROOT_CONFIG = Object.freeze({
  label: "Page",
  fields: {
    title: { type: "text", label: "Page title" },
  },
  defaultProps: {
    title: "",
  },
});

/**
 * Puck `config.components` for unified templates.
 * `metadata.blockType` is the portfolio section.type persisted in MongoDB.
 */
const PUCK_COMPONENTS = Object.freeze({
  ContactLeadForm: {
    label: "Contact / lead form",
    fields: {
      headline: { type: "text", label: "Headline" },
      enableForm: {
        type: "radio",
        label: "Lead form",
        options: [
          { label: "Show form", value: true },
          { label: "Hide form", value: false },
        ],
      },
      submitLabel: { type: "text", label: "Submit button label" },
      formFields: {
        type: "object",
        label: "Visible fields",
        objectFields: {
          showName: {
            type: "radio",
            label: "Name field",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          showEmail: {
            type: "radio",
            label: "Email field",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          showMessage: {
            type: "radio",
            label: "Message field",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
        },
      },
    },
    defaultProps: {
      headline: "Get in touch",
      enableForm: true,
      submitLabel: "Send message",
      formFields: {
        showName: true,
        showEmail: true,
        showMessage: true,
      },
    },
    metadata: {
      blockType: "contact",
      submissionEndpoint: "/api/contact",
    },
  },
  Gallery: {
    label: "Gallery",
    fields: {
      title: { type: "text", label: "Title" },
      images: {
        type: "array",
        label: "Images",
        min: 0,
        max: 48,
        arrayFields: {
          url: { type: "text", label: "Image URL" },
          caption: { type: "textarea", label: "Caption" },
        },
        defaultItemProps: {
          url: "",
          caption: "",
        },
      },
    },
    defaultProps: {
      title: "Gallery",
      images: [],
    },
    metadata: {
      blockType: "gallery",
    },
  },
  Services: {
    label: "Services",
    fields: {
      title: { type: "text", label: "Title" },
      items: {
        type: "array",
        label: "Services",
        min: 0,
        max: 32,
        arrayFields: {
          title: { type: "text", label: "Name" },
          description: { type: "textarea", label: "Description" },
          features: {
            type: "array",
            label: "Checklist bullets",
            min: 0,
            max: 24,
            arrayFields: {
              text: { type: "text", label: "Bullet" },
            },
            defaultItemProps: {
              text: "",
            },
          },
        },
        defaultItemProps: {
          title: "New service",
          description: "",
          features: [],
        },
      },
    },
    defaultProps: {
      title: "Our services",
      items: [],
    },
    metadata: {
      blockType: "services",
    },
  },
  Testimonials: {
    label: "Testimonials",
    fields: {
      title: { type: "text", label: "Title" },
      items: {
        type: "array",
        label: "Testimonials",
        min: 0,
        max: 32,
        arrayFields: {
          author: { type: "text", label: "Author" },
          quote: { type: "textarea", label: "Quote" },
          rating: { type: "number", label: "Rating (1–5)", min: 1, max: 5 },
        },
        defaultItemProps: {
          author: "",
          quote: "",
          rating: 5,
        },
      },
    },
    defaultProps: {
      title: "What clients say",
      items: [],
    },
    metadata: {
      blockType: "testimonials",
    },
  },
  SocialLinks: {
    label: "Social links",
    fields: {
      title: { type: "text", label: "Title", maxLength: 120 },
      platforms: {
        type: "object",
        label: "Platforms to show",
        objectFields: {
          github: {
            type: "radio",
            label: "GitHub",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          twitter: {
            type: "radio",
            label: "Twitter / X",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          linkedin: {
            type: "radio",
            label: "LinkedIn",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          instagram: {
            type: "radio",
            label: "Instagram",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          website: {
            type: "radio",
            label: "Website",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
        },
      },
    },
    defaultProps: {
      title: "Connect",
      platforms: {
        github: true,
        twitter: true,
        linkedin: true,
        instagram: false,
        website: true,
      },
    },
    metadata: {
      blockType: "socialLinks",
      linkSource: "GET /api/social-links/:portfolioId and portfolio.socialLinks fallback",
    },
  },
  QrCode: {
    label: "QR code",
    fields: {
      title: { type: "text", label: "Title", maxLength: 120 },
      target: {
        type: "text",
        label: "Target (site default, same-site path, or https URL)",
        maxLength: 2048,
      },
      size: { type: "number", label: "Size (px)", min: 64, max: 512 },
      caption: { type: "textarea", label: "Caption", maxLength: 500 },
    },
    defaultProps: {
      title: "Scan to visit",
      target: "",
      size: 160,
      caption: "",
    },
    metadata: {
      blockType: "qrCode",
      targetDefault: "published site URL when target is empty",
    },
  },
  VoucherOffer: {
    label: "Voucher / offer",
    fields: {
      title: { type: "text", label: "Title", maxLength: 120 },
      voucherId: { type: "text", label: "User voucher id (site owner)", maxLength: 24 },
      description: { type: "textarea", label: "Description", maxLength: 2000 },
      cta: { type: "text", label: "Call to action label", maxLength: 80 },
      ctaUrl: { type: "text", label: "CTA URL (https)", maxLength: 2048 },
    },
    defaultProps: {
      title: "Special offer",
      voucherId: "",
      description: "",
      cta: "Learn more",
      ctaUrl: "",
    },
    metadata: {
      blockType: "voucherOffer",
      voucherRef: "UserVoucher._id for portfolio owner; codes are never stored in section.data",
    },
  },
  Projects: {
    label: "Projects",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      items: {
        type: "array",
        label: "Projects",
        min: 0,
        max: 24,
        arrayFields: {
          name: { type: "text", label: "Name", maxLength: 200 },
          time: { type: "text", label: "Time / period", maxLength: 80 },
          description: { type: "textarea", label: "Description", maxLength: 2000 },
          about: { type: "textarea", label: "About", maxLength: 2000 },
          githubUrl: { type: "text", label: "Repository URL", maxLength: 2048 },
          liveUrl: { type: "text", label: "Live demo URL", maxLength: 2048 },
          link: { type: "text", label: "Project link", maxLength: 2048 },
        },
        defaultItemProps: {
          name: "",
          time: "",
          description: "",
          about: "",
          githubUrl: "",
          liveUrl: "",
          link: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Projects",
      items: [],
    },
    metadata: {
      blockType: "projects",
    },
  },
  Certifications: {
    label: "Certifications",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      items: {
        type: "array",
        label: "Certifications",
        min: 0,
        max: 48,
        arrayFields: {
          name: { type: "text", label: "Name", maxLength: 200 },
          issuer: { type: "text", label: "Issuer", maxLength: 200 },
          credentialId: { type: "text", label: "Credential ID", maxLength: 120 },
          earnedDate: { type: "text", label: "Earned date", maxLength: 40 },
          expiresDate: { type: "text", label: "Expires date", maxLength: 40 },
          url: { type: "text", label: "Credential URL", maxLength: 2048 },
        },
        defaultItemProps: {
          name: "",
          issuer: "",
          credentialId: "",
          earnedDate: "",
          expiresDate: "",
          url: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Certifications",
      items: [],
    },
    metadata: {
      blockType: "certifications",
    },
  },
  ClientLogos: {
    label: "Client logos",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      sectionIntro: { type: "textarea", label: "Section intro", maxLength: 500 },
      items: {
        type: "array",
        label: "Logos",
        min: 0,
        max: 48,
        arrayFields: {
          name: { type: "text", label: "Name", maxLength: 200 },
          logoUrl: { type: "text", label: "Logo image URL", maxLength: 2048 },
          url: { type: "text", label: "Link URL", maxLength: 2048 },
        },
        defaultItemProps: {
          name: "",
          logoUrl: "",
          url: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Trusted by",
      sectionIntro: "",
      items: [],
    },
    metadata: {
      blockType: "clientLogos",
    },
  },
  Process: {
    label: "Process steps",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      steps: {
        type: "array",
        label: "Steps",
        min: 0,
        max: 24,
        arrayFields: {
          number: { type: "number", label: "Step number", min: 1, max: 99 },
          title: { type: "text", label: "Title", maxLength: 200 },
          description: { type: "textarea", label: "Description", maxLength: 2000 },
        },
        defaultItemProps: {
          number: 1,
          title: "",
          description: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Our Simple Process",
      steps: [],
    },
    metadata: {
      blockType: "process",
    },
  },
  Languages: {
    label: "Languages",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      items: {
        type: "array",
        label: "Languages",
        min: 0,
        max: 48,
        arrayFields: {
          name: { type: "text", label: "Language", maxLength: 120 },
          proficiency: { type: "text", label: "Proficiency", maxLength: 80 },
        },
        defaultItemProps: {
          name: "",
          proficiency: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Languages",
      items: [],
    },
    metadata: {
      blockType: "languages",
    },
  },
  CaseStudy: {
    label: "Case study",
    fields: {
      title: { type: "text", label: "Title", maxLength: 200 },
      client: { type: "text", label: "Client", maxLength: 200 },
      industry: { type: "text", label: "Industry", maxLength: 120 },
      challenge: { type: "textarea", label: "Challenge", maxLength: 4000 },
      solution: { type: "textarea", label: "Solution", maxLength: 4000 },
      outcome: { type: "textarea", label: "Outcome", maxLength: 4000 },
      tools: {
        type: "array",
        label: "Tools",
        min: 0,
        max: 32,
        arrayFields: {
          entry: { type: "text", label: "Tool", maxLength: 200 },
        },
        defaultItemProps: {
          entry: "",
        },
      },
      metrics: {
        type: "array",
        label: "Metrics",
        min: 0,
        max: 32,
        arrayFields: {
          entry: { type: "text", label: "Metric", maxLength: 200 },
        },
        defaultItemProps: {
          entry: "",
        },
      },
      link: { type: "text", label: "Case study link", maxLength: 2048 },
    },
    defaultProps: {
      title: "",
      client: "",
      industry: "",
      challenge: "",
      solution: "",
      outcome: "",
      tools: [],
      metrics: [],
      link: "",
    },
    metadata: {
      blockType: "caseStudy",
    },
  },
  Stats: {
    label: "Statistics",
    fields: {
      yearsExperience: { type: "text", label: "Years of experience", maxLength: 20 },
      patientsServed: { type: "text", label: "Patients served", maxLength: 20 },
      successRate: { type: "text", label: "Success rate", maxLength: 20 },
      doctorsCount: { type: "text", label: "Doctors count", maxLength: 20 },
      visibility: {
        type: "object",
        label: "Metric visibility",
        objectFields: {
          yearsExperience: {
            type: "radio",
            label: "Show years of experience",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          patientsServed: {
            type: "radio",
            label: "Show patients served",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          successRate: {
            type: "radio",
            label: "Show success rate",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
          doctorsCount: {
            type: "radio",
            label: "Show doctors count",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
        },
      },
      showStatsSection: {
        type: "radio",
        label: "Show stats section",
        options: [
          { label: "Show", value: true },
          { label: "Hide", value: false },
        ],
      },
    },
    defaultProps: {
      yearsExperience: "0",
      patientsServed: "0",
      successRate: "0",
      doctorsCount: "0",
      visibility: {
        yearsExperience: true,
        patientsServed: true,
        successRate: true,
        doctorsCount: true,
      },
      showStatsSection: true,
    },
    metadata: {
      blockType: "stats",
    },
  },
  Team: {
    label: "Team",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      sectionIntro: { type: "textarea", label: "Section intro", maxLength: 500 },
      items: {
        type: "array",
        label: "Team members",
        min: 0,
        max: 24,
        arrayFields: {
          name: { type: "text", label: "Name", maxLength: 120 },
          role: { type: "text", label: "Role", maxLength: 120 },
          bio: { type: "textarea", label: "Bio", maxLength: 2000 },
          imageUrl: { type: "text", label: "Image URL", maxLength: 2048 },
          profileUrl: { type: "text", label: "Profile URL", maxLength: 2048 },
        },
        defaultItemProps: {
          name: "",
          role: "",
          bio: "",
          imageUrl: "",
          profileUrl: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Our team",
      sectionIntro: "",
      items: [],
    },
    metadata: {
      blockType: "team",
    },
  },
  VideoEmbed: {
    label: "Featured video",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      title: { type: "text", label: "Video title", maxLength: 200 },
      description: { type: "textarea", label: "Description", maxLength: 2000 },
      provider: { type: "text", label: "Provider", maxLength: 40 },
      embedUrl: { type: "text", label: "Embed URL", maxLength: 2048 },
      videoUrl: { type: "text", label: "Hosted video URL", maxLength: 2048 },
      posterImageUrl: { type: "text", label: "Poster image URL", maxLength: 2048 },
    },
    defaultProps: {
      sectionTitle: "Featured video",
      title: "",
      description: "",
      provider: "",
      embedUrl: "",
      videoUrl: "",
      posterImageUrl: "",
    },
    metadata: {
      blockType: "videoEmbed",
    },
  },
  Blog: {
    label: "Blog / articles",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      sectionSubtitle: { type: "textarea", label: "Section subtitle", maxLength: 500 },
      readMoreText: { type: "text", label: "Read more button text", maxLength: 80 },
      viewAllText: { type: "text", label: "View all text", maxLength: 80 },
      posts: {
        type: "array",
        label: "Posts",
        min: 0,
        max: 24,
        arrayFields: {
          id: { type: "text", label: "Post id (optional)", maxLength: 64 },
          slug: { type: "text", label: "Slug (optional)", maxLength: 120 },
          title: { type: "text", label: "Title", maxLength: 200 },
          category: { type: "text", label: "Category", maxLength: 80 },
          excerpt: { type: "textarea", label: "Excerpt", maxLength: 2000 },
          content: { type: "textarea", label: "Full content", maxLength: 20000 },
          image: { type: "text", label: "Image URL", maxLength: 2048 },
          url: { type: "text", label: "Post link (optional)", maxLength: 2048 },
          publishDate: { type: "text", label: "Publish date", maxLength: 40 },
          readTime: { type: "text", label: "Read time", maxLength: 40 },
        },
        defaultItemProps: {
          title: "",
          category: "",
          excerpt: "",
          content: "",
          image: "",
          url: "",
          publishDate: "",
          readTime: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Blog",
      sectionSubtitle: "",
      readMoreText: "Read More",
      viewAllText: "View All Posts",
      posts: [],
    },
    metadata: {
      blockType: "blog",
    },
  },
  Faq: {
    label: "FAQ",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      sectionIntro: { type: "textarea", label: "Section intro", maxLength: 500 },
      items: {
        type: "array",
        label: "Questions",
        min: 0,
        max: 30,
        arrayFields: {
          question: { type: "text", label: "Question", maxLength: 300 },
          answer: { type: "textarea", label: "Answer", maxLength: 2000 },
        },
        defaultItemProps: {
          question: "",
          answer: "",
        },
      },
    },
    defaultProps: {
      sectionTitle: "Frequently Asked Questions",
      sectionIntro: "",
      items: [],
    },
    metadata: {
      blockType: "faq",
    },
  },
  BookingRequest: {
    label: "Booking request",
    fields: {
      sectionTitle: { type: "text", label: "Section title", maxLength: 120 },
      intro: { type: "textarea", label: "Intro", maxLength: 2000 },
      services: {
        type: "array",
        label: "Services visitors can pick",
        min: 0,
        max: 32,
        arrayFields: {
          name: { type: "text", label: "Name", maxLength: 80 },
        },
        defaultItemProps: {
          name: "Consultation",
        },
      },
      minNoticeHours: { type: "number", label: "Minimum notice (hours)", min: 0, max: 168 },
      daysAheadMax: { type: "number", label: "Max days ahead", min: 1, max: 365 },
      timezone: { type: "text", label: "Timezone (IANA)", maxLength: 64 },
      confirmationText: { type: "textarea", label: "Confirmation text", maxLength: 500 },
    },
    defaultProps: {
      sectionTitle: "Request a time",
      intro: "Pick a window that works for you. We'll confirm availability by email.",
      services: [],
      minNoticeHours: 24,
      daysAheadMax: 30,
      timezone: "America/New_York",
      confirmationText: "Thanks — your request was sent.",
    },
    metadata: {
      blockType: "bookingRequest",
      submissionEndpoint: "/api/booking-requests",
    },
  },
  BusinessHours: {
    label: "Business hours",
    fields: {
      title: { type: "text", label: "Title" },
      timezone: { type: "text", label: "Timezone (IANA)" },
      schedule: {
        type: "array",
        label: "Weekly schedule",
        min: 0,
        max: 7,
        arrayFields: {
          day: { type: "text", label: "Day" },
          open: { type: "text", label: "Opens" },
          close: { type: "text", label: "Closes" },
          closed: {
            type: "radio",
            label: "Closed",
            options: [
              { label: "Closed", value: true },
              { label: "Open", value: false },
            ],
          },
        },
        defaultItemProps: {
          day: "Monday",
          open: "09:00",
          close: "17:00",
          closed: false,
        },
      },
    },
    defaultProps: {
      title: "Hours",
      timezone: "America/New_York",
      schedule: [],
    },
    metadata: {
      blockType: "hours",
    },
  },
});

const PUCK_COMPONENT_TYPES = Object.freeze(Object.keys(PUCK_COMPONENTS));

const FEATURE_GATED_COMPONENTS = Object.freeze({
  BookingRequest: {
    isEnabled: isFeatureComponentBookingEnabled,
    disabledCode: "FEATURE_COMPONENT_BOOKING_DISABLED",
  },
  Faq: {
    isEnabled: isFeatureComponentFaqEnabled,
    disabledCode: "FEATURE_COMPONENT_FAQ_DISABLED",
  },
  Blog: {
    isEnabled: isFeatureComponentBlogEnabled,
    disabledCode: "FEATURE_COMPONENT_BLOG_DISABLED",
  },
  VideoEmbed: {
    isEnabled: isComponentVideoEnabled,
    disabledCode: "FEATURE_COMPONENT_VIDEO_DISABLED",
  },
  Team: {
    isEnabled: isComponentTeamEnabled,
    disabledCode: "FEATURE_COMPONENT_TEAM_DISABLED",
  },
  Stats: {
    isEnabled: isComponentStatsEnabled,
    disabledCode: "FEATURE_COMPONENT_STATS_DISABLED",
  },
  Projects: {
    isEnabled: isComponentProjectsEnabled,
    disabledCode: "FEATURE_COMPONENT_PROJECTS_DISABLED",
  },
  Certifications: {
    isEnabled: isComponentCertificationsEnabled,
    disabledCode: "FEATURE_COMPONENT_CERTIFICATIONS_DISABLED",
  },
  ClientLogos: {
    isEnabled: isComponentClientLogosEnabled,
    disabledCode: "FEATURE_COMPONENT_CLIENT_LOGOS_DISABLED",
  },
  CaseStudy: {
    isEnabled: isFeatureComponentCaseStudyEnabled,
    disabledCode: "FEATURE_COMPONENT_CASE_STUDY_DISABLED",
  },
  Process: {
    isEnabled: isComponentProcessEnabled,
    disabledCode: "FEATURE_COMPONENT_PROCESS_DISABLED",
  },
  Languages: {
    isEnabled: isComponentLanguagesEnabled,
    disabledCode: "FEATURE_COMPONENT_LANGUAGES_DISABLED",
  },
});

const COMPONENT_ENABLED_CHECKS = Object.freeze(
  Object.fromEntries(
    Object.entries(FEATURE_GATED_COMPONENTS).map(([type, gate]) => [type, gate.isEnabled])
  )
);

const BOOKING_DISABLED_CODE = FEATURE_GATED_COMPONENTS.BookingRequest.disabledCode;
const FAQ_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Faq.disabledCode;
const BLOG_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Blog.disabledCode;
const VIDEO_DISABLED_CODE = FEATURE_GATED_COMPONENTS.VideoEmbed.disabledCode;
const TEAM_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Team.disabledCode;
const STATS_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Stats.disabledCode;
const PROJECTS_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Projects.disabledCode;
const CERTIFICATIONS_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Certifications.disabledCode;
const CLIENT_LOGOS_DISABLED_CODE = FEATURE_GATED_COMPONENTS.ClientLogos.disabledCode;
const CASE_STUDY_DISABLED_CODE = FEATURE_GATED_COMPONENTS.CaseStudy.disabledCode;
const PROCESS_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Process.disabledCode;
const LANGUAGES_DISABLED_CODE = FEATURE_GATED_COMPONENTS.Languages.disabledCode;

function resolvePuckComponentType(typeOrLegacyId) {
  if (typeof typeOrLegacyId !== "string") return null;
  const trimmed = typeOrLegacyId.trim();
  if (PUCK_COMPONENT_TYPES.includes(trimmed)) return trimmed;
  return LEGACY_TYPE_ALIASES[trimmed] || null;
}

function isComponentCatalogEnabled(type) {
  const gate = COMPONENT_ENABLED_CHECKS[type];
  if (gate && !gate()) return false;
  return true;
}

function enabledPuckComponentTypes() {
  return PUCK_COMPONENT_TYPES.filter(isComponentCatalogEnabled);
}

function normalizePuckType(typeOrLegacyId) {
  if (typeof typeOrLegacyId !== "string") return null;
  const trimmed = typeOrLegacyId.trim();
  let resolved = null;
  if (PUCK_COMPONENT_TYPES.includes(trimmed)) resolved = trimmed;
  else resolved = LEGACY_TYPE_ALIASES[trimmed] || null;
  if (!resolved) return null;
  if (!isComponentCatalogEnabled(resolved)) return null;
  return resolved;
}

function isFeatureComponentId(typeOrLegacyId) {
  return Boolean(normalizePuckType(typeOrLegacyId));
}

function assertComponentTypeEnabled(typeOrLegacyId) {
  const resolved = resolvePuckComponentType(typeOrLegacyId);
  if (!resolved) return;
  const gate = FEATURE_GATED_COMPONENTS[resolved];
  if (gate && !gate.isEnabled()) {
    const err = new Error(`${resolved} component is not enabled`);
    err.name = "ComponentConfigError";
    err.status = 404;
    err.code = gate.disabledCode;
    throw err;
  }
}

function blockTypeForComponent(typeOrLegacyId) {
  const type = normalizePuckType(typeOrLegacyId);
  if (!type) return null;
  return PUCK_COMPONENTS[type]?.metadata?.blockType || null;
}

function componentIdForBlockType(blockType) {
  for (const type of PUCK_COMPONENT_TYPES) {
    if (PUCK_COMPONENTS[type].metadata?.blockType !== blockType) continue;
    // Legacy agent blocks (e.g. faq) stay non-components when the catalog flag is off.
    if (type === "Faq" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Blog" && !isComponentCatalogEnabled(type)) return null;
    if (type === "VideoEmbed" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Team" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Stats" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Projects" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Certifications" && !isComponentCatalogEnabled(type)) return null;
    if (type === "ClientLogos" && !isComponentCatalogEnabled(type)) return null;
    if (type === "CaseStudy" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Process" && !isComponentCatalogEnabled(type)) return null;
    if (type === "Languages" && !isComponentCatalogEnabled(type)) return null;
    return type;
  }
  return null;
}

function isUnifiedTemplate(template) {
  return UNIFIED_SITE_TEMPLATES.includes(template);
}

function serializeComponentConfigForApi(entry, type) {
  const blockType = entry.metadata?.blockType;
  const blockMeta = blockType ? BLOCK_TYPES[blockType] : null;
  const { metadata, ...rest } = entry;
  return {
    ...rest,
    metadata: {
      ...metadata,
      version: REGISTRY_VERSION,
      templates: [...UNIFIED_SITE_TEMPLATES],
      blockLabel: blockMeta?.label,
    },
    type,
  };
}

function buildPuckConfig() {
  const components = {};
  for (const type of enabledPuckComponentTypes()) {
    components[type] = serializeComponentConfigForApi(PUCK_COMPONENTS[type], type);
  }
  return {
    root: { ...ROOT_CONFIG },
    components,
  };
}

function listComponentsForTemplate(template) {
  if (!isUnifiedTemplate(template)) {
    return [];
  }
  const config = buildPuckConfig();
  return enabledPuckComponentTypes().map((type) => ({
    type,
    ...config.components[type],
  }));
}

module.exports = {
  UNIFIED_SITE_TEMPLATES,
  REGISTRY_VERSION,
  PUCK_REFERENCE,
  LEGACY_TYPE_ALIASES,
  ROOT_CONFIG,
  PUCK_COMPONENTS,
  PUCK_COMPONENT_TYPES,
  normalizePuckType,
  isFeatureComponentId,
  blockTypeForComponent,
  componentIdForBlockType,
  isUnifiedTemplate,
  buildPuckConfig,
  listComponentsForTemplate,
  enabledPuckComponentTypes,
  isComponentCatalogEnabled,
  assertComponentTypeEnabled,
  resolvePuckComponentType,
  FEATURE_GATED_COMPONENTS,
  BOOKING_DISABLED_CODE,
  FAQ_DISABLED_CODE,
  BLOG_DISABLED_CODE,
  VIDEO_DISABLED_CODE,
  TEAM_DISABLED_CODE,
  STATS_DISABLED_CODE,
  PROJECTS_DISABLED_CODE,
  CERTIFICATIONS_DISABLED_CODE,
  CLIENT_LOGOS_DISABLED_CODE,
  CASE_STUDY_DISABLED_CODE,
  PROCESS_DISABLED_CODE,
  LANGUAGES_DISABLED_CODE,
};